begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();

insert into auth.users(instance_id, id, aud, role, raw_app_meta_data, raw_user_meta_data, is_anonymous, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', 'a1280000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', '{}', '{}', true, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'a1280000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', '{}', '{}', true, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'a1280000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', '{}', '{}', true, now(), now());
insert into public.groups(id, name, created_by) values
  ('b1280000-0000-4000-8000-000000000001', 'Templates A', 'a1280000-0000-4000-8000-000000000001'),
  ('b1280000-0000-4000-8000-000000000002', 'Templates B', 'a1280000-0000-4000-8000-000000000002');
insert into public.group_members(group_id, profile_id, role, added_by) values
  ('b1280000-0000-4000-8000-000000000001', 'a1280000-0000-4000-8000-000000000001', 'owner', 'a1280000-0000-4000-8000-000000000001'),
  ('b1280000-0000-4000-8000-000000000002', 'a1280000-0000-4000-8000-000000000002', 'owner', 'a1280000-0000-4000-8000-000000000002'),
  ('b1280000-0000-4000-8000-000000000001', 'a1280000-0000-4000-8000-000000000003', 'member', 'a1280000-0000-4000-8000-000000000001');
insert into public.shopping_lists(id, group_id, name, postal_code, created_by) values
  ('c1280000-0000-4000-8000-000000000001', 'b1280000-0000-4000-8000-000000000001', 'Source', '28001', 'a1280000-0000-4000-8000-000000000001'),
  ('c1280000-0000-4000-8000-000000000002', 'b1280000-0000-4000-8000-000000000001', 'Target', '28001', 'a1280000-0000-4000-8000-000000000001'),
  ('c1280000-0000-4000-8000-000000000003', 'b1280000-0000-4000-8000-000000000002', 'Foreign', '28002', 'a1280000-0000-4000-8000-000000000002'),
  ('c1280000-0000-4000-8000-000000000004', 'b1280000-0000-4000-8000-000000000001', 'Empty', '28001', 'a1280000-0000-4000-8000-000000000001'),
  ('c1280000-0000-4000-8000-000000000005', 'b1280000-0000-4000-8000-000000000001', 'Large', '28001', 'a1280000-0000-4000-8000-000000000001');
insert into public.shopping_intents(shopping_list_id, raw_text, normalized_name, requested_quantity)
select 'c1280000-0000-4000-8000-000000000005', 'Pan ' || index, 'pan', 1 from generate_series(1, 501) index;
insert into public.shopping_intents(shopping_list_id, raw_text, normalized_name, requested_quantity,
  requested_unit, package_count, package_size, package_unit, package_type, total_amount, brand_preference, variant, checked)
values ('c1280000-0000-4000-8000-000000000001', 'Dos botellas de agua', 'agua', 2, 'unit', 2, 1.5, 'l', 'bottle', 3, 'Solán', 'sin gas', true);
insert into public.shopping_intents(shopping_list_id, raw_text, normalized_name, requested_quantity)
values ('c1280000-0000-4000-8000-000000000001', 'Pan', 'pan', 1),
  ('c1280000-0000-4000-8000-000000000002', 'Arroz', 'arroz', 1);

select set_config('request.jwt.claims', '{"sub":"a1280000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select extensions.ok(not has_function_privilege('anon', 'public.manage_shopping_template(uuid,text,uuid,uuid,uuid,text)', 'execute'), 'unauthenticated clients cannot call the mutation');
select extensions.throws_ok($$select public.manage_shopping_template(
  extensions.gen_random_uuid(), 'save', 'b1280000-0000-4000-8000-000000000001',
  shopping_list_id => 'c1280000-0000-4000-8000-000000000004', template_name => 'Empty')
$$, '22023', 'Guarda una lista con entre 1 y 500 productos.', 'rejects empty snapshots');
select extensions.throws_ok($$select public.manage_shopping_template(
  extensions.gen_random_uuid(), 'save', 'b1280000-0000-4000-8000-000000000001',
  shopping_list_id => 'c1280000-0000-4000-8000-000000000005', template_name => 'Large')
$$, '22023', 'Guarda una lista con entre 1 y 500 productos.', 'rejects oversized snapshots without saving partially');
select extensions.throws_ok($$select public.manage_shopping_template(
  extensions.gen_random_uuid(), 'save', 'b1280000-0000-4000-8000-000000000001',
  shopping_list_id => 'c1280000-0000-4000-8000-000000000001', template_name => repeat('a', 81))
$$, '22023', 'El nombre debe tener entre 1 y 80 caracteres.', 'rejects names longer than 80 characters');
select extensions.throws_ok($$select public.manage_shopping_template(
  extensions.gen_random_uuid(), 'save', 'b1280000-0000-4000-8000-000000000001',
  shopping_list_id => 'c1280000-0000-4000-8000-000000000001', template_name => ' ')
$$, '22023', 'El nombre debe tener entre 1 y 80 caracteres.', 'rejects blank names');
select extensions.throws_ok($$select public.manage_shopping_template(
  extensions.gen_random_uuid(), 'save', 'b1280000-0000-4000-8000-000000000001',
  shopping_list_id => 'c1280000-0000-4000-8000-000000000003', template_name => 'Foreign')
$$, '42501', 'La lista no pertenece a este grupo.', 'cannot snapshot a foreign list');

select public.manage_shopping_template('d1280000-0000-4000-8000-000000000001', 'save',
  'b1280000-0000-4000-8000-000000000001', shopping_list_id => 'c1280000-0000-4000-8000-000000000001', template_name => ' Semanal ');
select public.manage_shopping_template('d1280000-0000-4000-8000-000000000001', 'save',
  'b1280000-0000-4000-8000-000000000001', shopping_list_id => 'c1280000-0000-4000-8000-000000000001', template_name => ' Semanal ');
select extensions.is((select count(*)::integer from public.shopping_templates), 1, 'saving is idempotent');
select extensions.is((select name from public.shopping_templates), 'Semanal', 'trims names');
select extensions.is((select jsonb_array_length(items) from public.shopping_templates), 2, 'includes checked products');
select extensions.ok((select not exists (select 1 from jsonb_array_elements(items) item
  where item ?| array['id', 'shopping_list_id', 'checked', 'product_link', 'linked_offer_id', 'created_at'])
  from public.shopping_templates), 'snapshot excludes source IDs, checked status and price links');
select extensions.throws_ok($$select public.manage_shopping_template('d1280000-0000-4000-8000-000000000001', 'save',
  'b1280000-0000-4000-8000-000000000001', shopping_list_id => 'c1280000-0000-4000-8000-000000000001', template_name => 'Other')
$$, '22023', 'operation_id was already used for a different mutation', 'rejects operation reuse with changed payload');

delete from public.shopping_lists where id = 'c1280000-0000-4000-8000-000000000001';
select extensions.is((select count(*)::integer from public.shopping_templates), 1, 'survives deleting the original list');
select public.manage_shopping_template('d1280000-0000-4000-8000-000000000002', 'apply',
  'b1280000-0000-4000-8000-000000000001', template_id => (select id from public.shopping_templates),
  shopping_list_id => 'c1280000-0000-4000-8000-000000000002');
select extensions.is((select count(*)::integer from public.shopping_intents where shopping_list_id = 'c1280000-0000-4000-8000-000000000002'), 3, 'appends without replacing existing items');
select extensions.ok((select bool_and(not checked and product_link is null and linked_offer_id is null)
  from public.shopping_intents where shopping_list_id = 'c1280000-0000-4000-8000-000000000002'), 'all copied products start pending with no stale links');
select extensions.ok((select requested_quantity = 2 and package_count = 2 and package_size = 1.5
  and package_unit = 'l' and package_type = 'bottle' and total_amount = 3
  and brand_preference = 'Solán' and variant = 'sin gas'
  from public.shopping_intents where shopping_list_id = 'c1280000-0000-4000-8000-000000000002' and normalized_name = 'agua'), 'preserves structured quantities, brand and variant');
update public.shopping_intents set checked = true where shopping_list_id = 'c1280000-0000-4000-8000-000000000002' and normalized_name = 'agua';
select public.manage_shopping_template('d1280000-0000-4000-8000-000000000002', 'apply',
  'b1280000-0000-4000-8000-000000000001', template_id => (select id from public.shopping_templates),
  shopping_list_id => 'c1280000-0000-4000-8000-000000000002');
select extensions.is((select count(*)::integer from public.shopping_intents where shopping_list_id = 'c1280000-0000-4000-8000-000000000002'), 3, 'retry does not append twice');
select extensions.ok((select checked from public.shopping_intents where shopping_list_id = 'c1280000-0000-4000-8000-000000000002' and normalized_name = 'agua'), 'retry preserves later edits');
select extensions.throws_ok($$select public.manage_shopping_template(extensions.gen_random_uuid(), 'apply',
  'b1280000-0000-4000-8000-000000000001', template_id => (select id from public.shopping_templates),
  shopping_list_id => 'c1280000-0000-4000-8000-000000000003')
$$, '42501', 'La lista no pertenece a este grupo.', 'cannot apply across groups');

select set_config('request.jwt.claims', '{"sub":"a1280000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select extensions.is((select count(*)::integer from public.shopping_templates), 0, 'RLS hides another group templates');
select extensions.throws_ok($$select public.manage_shopping_template(extensions.gen_random_uuid(), 'delete',
  'b1280000-0000-4000-8000-000000000001', template_id => 'e1280000-0000-4000-8000-000000000001')
$$, '42501', 'No tienes acceso a las plantillas de este grupo.', 'outsiders cannot mutate templates');
select extensions.throws_ok($$insert into public.shopping_templates(group_id, name, items)
  values ('b1280000-0000-4000-8000-000000000002', 'Injected', '[{}]')
$$, '42501', null, 'clients cannot inject arbitrary template data');

select set_config('request.jwt.claims', '{"sub":"a1280000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select extensions.is((select count(*)::integer from public.shopping_templates), 1, 'other group members can read templates');
select public.manage_shopping_template('d1280000-0000-4000-8000-000000000003', 'rename',
  'b1280000-0000-4000-8000-000000000001', template_id => (select id from public.shopping_templates), template_name => ' Compra habitual ');
select extensions.is((select name from public.shopping_templates), 'Compra habitual', 'group members can rename a template');
select public.manage_shopping_template('d1280000-0000-4000-8000-000000000004', 'delete',
  'b1280000-0000-4000-8000-000000000001', template_id => (select id from public.shopping_templates));
select extensions.is((select count(*)::integer from public.shopping_templates), 0, 'group members can delete a template');
select extensions.is((select count(*)::integer from public.shopping_intents where shopping_list_id = 'c1280000-0000-4000-8000-000000000002'), 3, 'deleting a template preserves copied products');

select * from extensions.finish();
rollback;
