-- Server-owned policy. Installing this migration preserves today's free access.
create table private.premium_policy (
  singleton boolean primary key default true check (singleton),
  enforcement_enabled boolean not null default false,
  monthly_ai_limit integer not null default 50 check (monthly_ai_limit between 1 and 10000),
  billing_environment text not null default 'production' check (billing_environment in ('sandbox', 'production')),
  version bigint not null default 1,
  updated_at timestamptz not null default now()
);
insert into private.premium_policy(singleton) values (true);
create table private.billing_subscriptions (
  actor_id uuid not null references public.profiles(id) on delete cascade,
  environment text not null check (environment in ('sandbox', 'production')),
  active boolean not null,
  period_start timestamptz,
  period_end timestamptz,
  valid_until timestamptz,
  product_id text,
  store text,
  snapshot_at timestamptz not null,
  checked_at timestamptz not null default now(),
  primary key (actor_id, environment),
  check (not active or (period_start is not null and period_end > period_start and valid_until >= period_end))
);
create table private.premium_ai_usage (
  actor_id uuid not null references public.profiles(id) on delete cascade,
  environment text not null,
  period_start timestamptz not null,
  requests integer not null default 0 check (requests >= 0),
  primary key (actor_id, environment, period_start)
);
-- No transcripts or model responses are stored. A repeated UUID is never sent twice.
create table private.premium_voice_requests (
  request_id uuid primary key,
  actor_id uuid not null references public.profiles(id) on delete cascade,
  input_hash text not null check (input_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now()
);
create index premium_voice_requests_created_idx on private.premium_voice_requests(created_at);
create table private.billing_events (
  event_id text primary key check (char_length(event_id) between 1 and 200),
  environment text not null check (environment in ('sandbox', 'production')),
  actors uuid[] not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
create index billing_events_pending_idx on private.billing_events(received_at) where processed_at is null;
create table private.billing_reconciliation_requests (
  actor_id uuid primary key references public.profiles(id) on delete cascade,
  requested_at timestamptz not null default now()
);
revoke all on private.premium_policy, private.billing_subscriptions, private.premium_ai_usage,
  private.premium_voice_requests, private.billing_events, private.billing_reconciliation_requests
  from public, anon, authenticated;

create function public.get_premium_policy()
returns jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(policy) - 'singleton' from private.premium_policy policy where singleton;
$$;
create function public.publish_premium_policy(enabled boolean, monthly_limit integer, billing_environment text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if enabled is null or monthly_limit is null or monthly_limit not between 1 and 10000
     or billing_environment is null or billing_environment not in ('sandbox', 'production') then
    raise exception using errcode = '22023', message = 'Invalid premium configuration';
  end if;
  update private.premium_policy policy set enforcement_enabled = enabled,
    monthly_ai_limit = monthly_limit, billing_environment = $3, version = version + 1, updated_at = clock_timestamp()
    where singleton;
  if not found then raise exception 'Premium policy is missing'; end if;
  return public.get_premium_policy();
end;
$$;

create function private.has_premium(actor uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from private.billing_subscriptions subscription
    join private.premium_policy policy on policy.billing_environment = subscription.environment
    join auth.users account on account.id = subscription.actor_id
    where subscription.actor_id = actor and account.is_anonymous is false and subscription.active
      and subscription.period_start <= now() and subscription.valid_until > now()
      and subscription.checked_at > now() - interval '24 hours');
$$;
create function private.require_premium(actor uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare enabled boolean;
begin
  select enforcement_enabled into enabled from private.premium_policy where singleton;
  if enabled is null then raise exception using errcode = 'PT503', message = 'No se pudo comprobar el acceso premium. Reintenta.'; end if;
  if not enabled then return; end if;
  if exists(select 1 from private.billing_subscriptions subscription join private.premium_policy policy
    on policy.billing_environment = subscription.environment
    where subscription.actor_id = actor and subscription.active and subscription.valid_until > now()
      and subscription.checked_at <= now() - interval '24 hours') then
    raise exception using errcode = 'PT503', message = 'Actualiza el estado de tu suscripción y reintenta.';
  end if;
  if not private.has_premium(actor) then
    raise exception using errcode = 'PT403', message = 'Esta función requiere Premium. Actualiza la app o abre Premium en Ajustes.';
  end if;
end;
$$;
create function public.get_premium_status()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  policy private.premium_policy%rowtype;
  subscription private.billing_subscriptions%rowtype;
  entitled boolean;
  used integer := 0;
  linked boolean;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  select * into policy from private.premium_policy where singleton;
  if not found then raise exception using errcode = 'PT503', message = 'No se pudo comprobar el acceso premium.'; end if;
  select * into subscription from private.billing_subscriptions
    where actor_id = auth.uid() and environment = policy.billing_environment;
  entitled := private.has_premium(auth.uid());
  select coalesce((select requests from private.premium_ai_usage where actor_id = auth.uid()
    and environment = policy.billing_environment and period_start = subscription.period_start), 0) into used;
  select is_anonymous is false into linked from auth.users where id = auth.uid();
  return jsonb_build_object('enforcementEnabled', policy.enforcement_enabled, 'policyVersion', policy.version,
    'active', entitled, 'accountLinked', coalesce(linked, false),
    'canUseAi', not policy.enforcement_enabled or entitled,
    'canUseTemplates', not policy.enforcement_enabled or entitled,
    'aiMonthlyLimit', case when policy.enforcement_enabled then policy.monthly_ai_limit else null end,
    'aiRemaining', case when policy.enforcement_enabled then greatest(0, policy.monthly_ai_limit - used) else null end,
    'periodEnd', subscription.valid_until,
    'hasSubscription', subscription.actor_id is not null,
    'verificationRequired', coalesce(subscription.active and subscription.valid_until > now()
      and subscription.checked_at <= now() - interval '24 hours', false));
end;
$$;

-- The service role may verify a user, but clients cannot assert an actor themselves.
create function public.assert_voice_ai_access(actor_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from auth.users where id = actor_id) then
    raise exception using errcode = '42501', message = 'Authentication required';
  end if;
  perform private.require_premium(actor_id);
end;
$$;
create function public.reserve_premium_voice_request(actor_id uuid, request_id uuid, input_hash text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  policy private.premium_policy%rowtype;
  subscription private.billing_subscriptions%rowtype;
  previous private.premium_voice_requests%rowtype;
  used integer;
begin
  if request_id is null or input_hash is null or input_hash !~ '^[a-f0-9]{64}$' then
    raise exception using errcode = '22023', message = 'Invalid voice request';
  end if;
  if not exists(select 1 from auth.users where id = actor_id) then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(request_id::text, 42));
  select * into previous from private.premium_voice_requests request where request.request_id = $2;
  if found then
    if previous.actor_id <> $1 or previous.input_hash <> $3 then
      raise exception using errcode = '22023', message = 'Request ID was already used';
    end if;
    raise exception using errcode = 'PT409', message = 'Este dictado ya se ha enviado. No se volverá a consumir cuota; inicia otro dictado si necesitas repetirlo.';
  end if;
  perform private.require_premium(actor_id);
  select * into policy from private.premium_policy where singleton;
  if policy.enforcement_enabled then
    -- Serialize quota reservations for one account/period, including its last request.
    perform pg_advisory_xact_lock(hashtextextended(actor_id::text, 43));
    select * into subscription from private.billing_subscriptions entry
      where entry.actor_id = $1 and entry.environment = policy.billing_environment;
    insert into private.premium_ai_usage(actor_id, environment, period_start)
      values ($1, policy.billing_environment, subscription.period_start) on conflict do nothing;
    select requests into used from private.premium_ai_usage usage where usage.actor_id = $1
      and usage.environment = policy.billing_environment and usage.period_start = subscription.period_start for update;
    if used >= policy.monthly_ai_limit then raise exception using errcode = 'PT429', message = 'Has agotado las interpretaciones IA de este período. Puedes usar el modo local.'; end if;
    update private.premium_ai_usage usage set requests = used + 1 where usage.actor_id = $1
      and usage.environment = policy.billing_environment and usage.period_start = subscription.period_start;
  end if;
  insert into private.premium_voice_requests(request_id, actor_id, input_hash) values ($2, $1, $3);
end;
$$;

-- Keep the existing template RPC contract, its snapshots and idempotent results.
alter function public.manage_shopping_template(uuid, text, uuid, uuid, uuid, text) set schema private;
revoke all on function private.manage_shopping_template(uuid, text, uuid, uuid, uuid, text) from public, anon, authenticated;
create function public.manage_shopping_template(operation_id uuid, action text, group_id uuid,
  template_id uuid default null, shopping_list_id uuid default null, template_name text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_group_member(group_id) then
    raise exception using errcode = '42501', message = 'No tienes acceso a las plantillas de este grupo.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(operation_id::text, 44));
  if action in ('save', 'apply') and not exists(select 1 from private.shopping_operations operation
    where operation.operation_id = $1 and operation.actor_id = auth.uid()
      and operation.action = 'template_' || $2
      and operation.request_payload = jsonb_build_object('groupId', $3, 'templateId', $4, 'listId', $5, 'name', $6)) then
    perform private.require_premium(auth.uid());
  end if;
  return private.manage_shopping_template($1, $2, $3, $4, $5, $6);
end;
$$;

create function public.record_billing_snapshot(actor_id uuid, billing_environment text,
  snapshot_at timestamptz, active boolean, period_start timestamptz default null,
  period_end timestamptz default null, valid_until timestamptz default null,
  product_id text default null, store text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from auth.users account where account.id = actor_id and account.is_anonymous is false) then
    raise exception using errcode = '42501', message = 'A linked account is required';
  end if;
  if billing_environment is null or billing_environment not in ('sandbox', 'production') or active is null
    or snapshot_at is null or snapshot_at > clock_timestamp() + interval '5 minutes' then
    raise exception using errcode = '22023', message = 'Invalid billing snapshot';
  end if;
  insert into private.billing_subscriptions as subscription
    (actor_id, environment, active, period_start, period_end, valid_until, product_id, store, snapshot_at)
    values ($1, $2, $4, $5, $6, $7, $8, $9, $3)
    on conflict on constraint billing_subscriptions_pkey do update set active = excluded.active,
      period_start = excluded.period_start, period_end = excluded.period_end, valid_until = excluded.valid_until,
      product_id = excluded.product_id, store = excluded.store, snapshot_at = excluded.snapshot_at, checked_at = clock_timestamp()
    where subscription.snapshot_at <= excluded.snapshot_at;
  update private.billing_events event set processed_at = clock_timestamp()
    where event.environment = $2 and event.processed_at is null and not exists(
      select 1 from unnest(event.actors) actor where exists(select 1 from auth.users account where account.id = actor)
        and not exists(select 1 from private.billing_subscriptions subscription
          where subscription.actor_id = actor and subscription.environment = $2 and subscription.checked_at >= event.received_at));
end;
$$;
create function public.enqueue_billing_event(event_id text, billing_environment text, actors uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare known_actors uuid[];
begin
  if actors is null or cardinality(actors) > 100 then raise exception using errcode = '22023', message = 'Invalid event actors'; end if;
  select coalesce(array_agg(distinct account.id), '{}'::uuid[]) into known_actors from auth.users account
    where account.id = any(actors) and account.is_anonymous is false;
  insert into private.billing_events(event_id, environment, actors, processed_at)
    values ($1, $2, known_actors, case when cardinality(known_actors) = 0 then now() else null end) on conflict do nothing;
end;
$$;
create function public.claim_billing_reconciliation(actor_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare claimed boolean;
begin
  insert into private.billing_reconciliation_requests as request(actor_id) values ($1)
    on conflict on constraint billing_reconciliation_requests_pkey do update set requested_at = clock_timestamp()
    where request.requested_at < clock_timestamp() - interval '10 seconds' returning true into claimed;
  return coalesce(claimed, false);
end;
$$;
create function public.billing_reconciliation_targets(billing_environment text)
returns table(actor_id uuid) language sql stable security definer set search_path = '' as $$
  select candidate.actor_id from (
    select actor as actor_id, min(event.received_at) as due_at from private.billing_events event
      cross join unnest(event.actors) actor where event.environment = $1 and event.processed_at is null group by actor
    union all
    select subscription.actor_id, subscription.checked_at from private.billing_subscriptions subscription
      where subscription.environment = $1 and subscription.checked_at < now() - interval '15 minutes'
        and (subscription.active or subscription.valid_until > now() - interval '7 days')
  ) candidate join auth.users account on account.id = candidate.actor_id
  where account.is_anonymous is false group by candidate.actor_id order by min(candidate.due_at) limit 25;
$$;
create function public.cleanup_billing_history()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from private.premium_voice_requests where request_id in
    (select request_id from private.premium_voice_requests where created_at < now() - interval '7 days' order by created_at limit 5000);
  delete from private.billing_events where event_id in
    (select event_id from private.billing_events where processed_at < now() - interval '30 days' order by received_at limit 5000);
  delete from private.premium_ai_usage where (actor_id, environment, period_start) in
    (select actor_id, environment, period_start from private.premium_ai_usage where period_start < now() - interval '180 days' limit 5000);
end;
$$;

revoke all on function private.has_premium(uuid), private.require_premium(uuid) from public, anon, authenticated;
revoke all on function public.get_premium_status(), public.manage_shopping_template(uuid,text,uuid,uuid,uuid,text) from public, anon;
grant execute on function public.get_premium_status(), public.manage_shopping_template(uuid,text,uuid,uuid,uuid,text) to authenticated;
revoke all on function public.get_premium_policy(), public.publish_premium_policy(boolean,integer,text),
  public.assert_voice_ai_access(uuid), public.reserve_premium_voice_request(uuid,uuid,text),
  public.record_billing_snapshot(uuid,text,timestamptz,boolean,timestamptz,timestamptz,timestamptz,text,text),
  public.enqueue_billing_event(text,text,uuid[]), public.claim_billing_reconciliation(uuid),
  public.billing_reconciliation_targets(text), public.cleanup_billing_history() from public, anon, authenticated;
grant execute on function public.get_premium_policy(), public.publish_premium_policy(boolean,integer,text),
  public.assert_voice_ai_access(uuid), public.reserve_premium_voice_request(uuid,uuid,text),
  public.record_billing_snapshot(uuid,text,timestamptz,boolean,timestamptz,timestamptz,timestamptz,text,text),
  public.enqueue_billing_event(text,text,uuid[]), public.claim_billing_reconciliation(uuid),
  public.billing_reconciliation_targets(text), public.cleanup_billing_history() to service_role;
