-- Templates are group-owned snapshots, independent of their source list.
create table public.shopping_templates (
  id uuid primary key default extensions.gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 500),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index shopping_templates_group_id_idx on public.shopping_templates(group_id);
alter table public.shopping_templates enable row level security;
revoke all on public.shopping_templates from public, anon, authenticated;
grant select on public.shopping_templates to authenticated;
create policy shopping_templates_read_members on public.shopping_templates
  for select to authenticated using (private.is_group_member(group_id));

create function public.manage_shopping_template(
  operation_id uuid, action text, group_id uuid,
  template_id uuid default null, shopping_list_id uuid default null,
  template_name text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  previous private.shopping_operations%rowtype;
  claimed boolean;
  request jsonb := jsonb_build_object('groupId', group_id, 'templateId', template_id,
    'listId', shopping_list_id, 'name', template_name);
  saved public.shopping_templates%rowtype;
  snapshot jsonb;
  result jsonb;
  affected integer;
begin
  if auth.uid() is null or not private.is_group_member(group_id) then
    raise exception using errcode = '42501', message = 'No tienes acceso a las plantillas de este grupo.';
  end if;
  if operation_id is null or action is null or action not in ('save', 'apply', 'rename', 'delete') then
    raise exception using errcode = '22023', message = 'Operación de plantilla no válida.';
  end if;
  if action in ('save', 'rename') and
    (template_name is null or char_length(btrim(template_name)) not between 1 and 80) then
    raise exception using errcode = '22023', message = 'El nombre debe tener entre 1 y 80 caracteres.';
  end if;
  if action in ('save', 'apply') and not exists (
    select 1 from public.shopping_lists list where list.id = shopping_list_id and list.group_id = $3
  ) then
    raise exception using errcode = '42501', message = 'La lista no pertenece a este grupo.';
  end if;
  insert into private.shopping_operations(operation_id, actor_id, action, request_payload)
    values ($1, auth.uid(), 'template_' || $2, request)
    on conflict do nothing returning true into claimed;
  if not coalesce(claimed, false) then
    select * into previous from private.shopping_operations operation where operation.operation_id = $1;
    if previous.actor_id <> auth.uid() or previous.action <> 'template_' || $2 or previous.request_payload <> request then
      raise exception using errcode = '22023', message = 'operation_id was already used for a different mutation';
    end if;
    return previous.result_payload;
  end if;

  if action = 'save' then
    -- Only copy purchase intent. Never persist checked state, offers, prices or IDs of source items.
    select jsonb_agg(to_jsonb(item) order by item.created_at, item.id) into snapshot from (
      select intent.raw_text, intent.normalized_name, intent.requested_quantity,
        intent.requested_unit, intent.package_count, intent.package_size, intent.package_unit,
        intent.package_type, intent.total_amount, intent.brand_preference, intent.variant,
        intent.product_concept_id, intent.created_at, intent.id
      from public.shopping_intents intent where intent.shopping_list_id = $5
    ) item;
    if snapshot is null or jsonb_array_length(snapshot) not between 1 and 500 then
      raise exception using errcode = '22023', message = 'Guarda una lista con entre 1 y 500 productos.';
    end if;
    select jsonb_agg(value - 'id' - 'created_at' order by ordinal) into snapshot
      from jsonb_array_elements(snapshot) with ordinality as entries(value, ordinal);
    insert into public.shopping_templates(group_id, name, items, created_by)
      values ($3, btrim(template_name), snapshot, auth.uid()) returning * into saved;
    result := to_jsonb(saved);
  else
    select * into saved from public.shopping_templates template
      where template.id = template_id and template.group_id = $3 for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'La plantilla ya no está disponible.';
    end if;
    if action = 'apply' then
      -- One transaction: append every item, all unchecked, with fresh IDs and no price links.
      insert into public.shopping_intents(shopping_list_id, raw_text, normalized_name,
        requested_quantity, requested_unit, package_count, package_size, package_unit,
        package_type, total_amount, brand_preference, variant, product_concept_id, created_by, created_at)
      select $5, item.raw_text, item.normalized_name, item.requested_quantity,
        item.requested_unit, item.package_count, item.package_size, item.package_unit,
        item.package_type, item.total_amount, item.brand_preference, item.variant,
        (select concept.id from public.product_concepts concept where concept.id = item.product_concept_id),
        auth.uid(), clock_timestamp()
      from jsonb_populate_recordset(null::public.shopping_intents, saved.items) item;
      get diagnostics affected = row_count;
      result := jsonb_build_object('added', affected);
    elsif action = 'rename' then
      update public.shopping_templates template set name = btrim(template_name)
        where template.id = template_id returning * into saved;
      result := to_jsonb(saved);
    else
      delete from public.shopping_templates template where template.id = template_id;
      result := jsonb_build_object('deleted', template_id);
    end if;
  end if;
  update private.shopping_operations operation set result_payload = result where operation.operation_id = $1;
  return result;
end;
$$;
revoke all on function public.manage_shopping_template(uuid, text, uuid, uuid, uuid, text) from public, anon;
grant execute on function public.manage_shopping_template(uuid, text, uuid, uuid, uuid, text) to authenticated;

create function private.broadcast_shopping_template_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.broadcast_changes('group:' || coalesce(new.group_id, old.group_id)::text,
    tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  return null;
end;
$$;
revoke all on function private.broadcast_shopping_template_change() from public, anon, authenticated;
create trigger broadcast_shopping_template_changes after insert or update or delete
  on public.shopping_templates for each row execute function private.broadcast_shopping_template_change();
