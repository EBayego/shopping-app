update private.offer_freshness_policy
set very_stale_after = interval '14 days', updated_at = now()
where singleton;

alter table public.retailer_market_postal_codes
  add column verified_at timestamptz not null default now();

-- Use only a public shop with usable offers. Keep other Eroski mappings intact.
create function private.link_eroski_public_market()
returns void
language sql
set search_path = ''
as $$
  with public_shop as (
    select market.retailer_id, market.id
    from public.retailer_markets market
    join public.retailers retailer on retailer.id = market.retailer_id
    where retailer.code = 'EROSKI'
      and market.metadata->>'marketResolution' = 'public-default'
      and exists (
        select 1
        from public.retailer_products product
        join public.product_offers offer on offer.retailer_product_id = product.id
          and offer.market_id = market.id
        where product.market_id = market.id and product.active
      )
    order by (
      select max(run.finished_at) from public.provider_sync_runs run
      where run.market_id = market.id and run.sync_type = 'catalog_sync'
        and run.status = 'succeeded' and run.offers_seen > 0
        and run.metadata->>'fullCatalog' = 'true'
    ) desc nulls last, market.updated_at desc, market.id
    limit 1
  ), postal_codes as (
    select postal_code from public.shopping_lists
    union select postal_code from public.retailer_market_postal_codes
    union select postal_code from public.provider_job_schedules
  )
  insert into public.retailer_market_postal_codes as mapping (retailer_id, market_id, postal_code)
  select shop.retailer_id, shop.id, postal_codes.postal_code
  from public_shop shop cross join postal_codes
  order by postal_codes.postal_code
  on conflict (retailer_id, postal_code) do update
  set market_id = excluded.market_id, verified_at = now()
  where mapping.market_id <> excluded.market_id
    and exists (
      select 1 from public.retailer_markets previous_shop
      where previous_shop.id = mapping.market_id
        and previous_shop.metadata->>'marketResolution' = 'public-default'
    );
$$;

create function private.link_eroski_after_catalog()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.retailer_markets market
    join public.retailers retailer on retailer.id = market.retailer_id
    where market.id = new.market_id and retailer.code = 'EROSKI'
      and market.metadata->>'marketResolution' = 'public-default'
  ) then
    perform private.link_eroski_public_market();
  end if;
  return new;
end;
$$;

create trigger link_eroski_after_catalog
after update of status on public.provider_sync_runs
for each row when (
  old.status = 'running' and new.status = 'succeeded'
  and new.sync_type = 'catalog_sync' and new.offers_seen > 0
  and new.metadata->>'fullCatalog' = 'true'
)
execute function private.link_eroski_after_catalog();

revoke all on function private.link_eroski_public_market() from public, anon, authenticated, service_role;
revoke all on function private.link_eroski_after_catalog() from public, anon, authenticated, service_role;

create or replace function public.dispatch_due_provider_jobs()
returns table (enqueued_count integer, max_jobs_per_tick integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  runtime public.ingestion_runtime_config%rowtype;
  dispatched integer;
begin
  -- Serialize ticks so two dispatchers cannot enqueue the same logical market.
  perform pg_advisory_xact_lock(hashtextextended('dispatch_due_provider_jobs', 0));
  perform private.cleanup_ingestion_history();
  perform private.link_eroski_public_market();
  select * into strict runtime from public.ingestion_runtime_config where singleton;

  insert into public.provider_job_schedules (retailer_id, request_type, postal_code)
  select retailer.id, request_kind.request_type, scope.postal_code
  from public.retailers retailer
  cross join lateral (
    select 'PRICE_REFRESH'::public.refresh_request_type as request_type
    where 'PRICE_REFRESH' = any(retailer.capabilities)
    union all
    select 'CATALOG_SYNC'::public.refresh_request_type
    where 'CATALOG' = any(retailer.capabilities)
  ) request_kind
  cross join (
    select postal_code from public.shopping_lists
    union select postal_code from public.retailer_market_postal_codes
  ) scope
  where retailer.operational_status <> 'DISABLED'
  on conflict (retailer_id, request_type, postal_code) do nothing;

  with scopes as materialized (
    select schedule.*, mapping.market_id,
      case
        when retailer.code = 'EROSKI' then 'public-default'
        when retailer.code = 'MERCADONA' and market.external_id like 'warehouse:%'
          and (schedule.request_type = 'PRICE_REFRESH' or mapping.verified_at > now() - interval '7 days')
          then market.external_id
        else 'postal:' || schedule.postal_code
      end as scope_key,
      retailer.code = 'MERCADONA' and schedule.request_type = 'CATALOG_SYNC'
        and (market.external_id is null or market.external_id not like 'warehouse:%'
          or mapping.verified_at <= now() - interval '7 days') as resolves_warehouse
    from public.provider_job_schedules schedule
    join public.retailers retailer on retailer.id = schedule.retailer_id
    left join public.retailer_market_postal_codes mapping
      on mapping.retailer_id = schedule.retailer_id and mapping.postal_code = schedule.postal_code
    left join public.retailer_markets market on market.id = mapping.market_id
    where retailer.operational_status <> 'DISABLED'
  ), representatives as (
    select distinct on (retailer_id, request_type, scope_key) *
    from scopes scope
    where scope.enabled
    -- A newly discovered alias inherits the cadence of an already scheduled market.
    order by retailer_id, request_type, scope_key, last_dispatched_at desc nulls last,
      next_run_at, postal_code
  ), due as materialized (
    select * from representatives where next_run_at <= now()
  ), eligible as materialized (
    select due.*
    from due
    where due.request_type = 'CATALOG_SYNC' or exists (
      select 1 from public.retailer_products product
      where product.retailer_id = due.retailer_id and product.market_id = due.market_id and product.active
    )
  ), enqueued as (
    insert into public.refresh_requests (retailer_id, request_type, postal_code, requested_by, metadata)
    select job.retailer_id, job.request_type, job.postal_code, 'scheduler',
      jsonb_build_object('scheduleId', job.id) || case when job.resolves_warehouse then
        jsonb_build_object('coverageSince', now() - make_interval(mins => runtime.catalog_sync_interval_minutes))
      else '{}'::jsonb end
    from eligible job
    where not exists (
      select 1 from public.refresh_requests request
      join scopes existing on existing.retailer_id = request.retailer_id
        and existing.request_type = request.request_type and existing.postal_code = request.postal_code
      where existing.retailer_id = job.retailer_id and existing.request_type = job.request_type
        and existing.scope_key = job.scope_key
        and request.requested_by = 'scheduler' and request.status in ('PENDING', 'RUNNING')
    )
    on conflict do nothing
    returning id
  ), rescheduled as (
    update public.provider_job_schedules schedule
    set next_run_at = now() + make_interval(mins => case schedule.request_type
          when 'PRICE_REFRESH' then runtime.price_refresh_interval_minutes
          else runtime.catalog_sync_interval_minutes end),
        last_dispatched_at = case when eligible.id is null then schedule.last_dispatched_at else now() end
    from scopes member
    join due using (retailer_id, request_type, scope_key)
    left join eligible on eligible.id = due.id
    where schedule.id = member.id and schedule.enabled
  )
  select count(*)::integer into dispatched from enqueued;

  return query select dispatched, runtime.max_jobs_per_tick;
end;
$$;

comment on function public.dispatch_due_provider_jobs is
  'Queues one job per verified Mercadona warehouse, public Eroski shop or postal scope, and preserves the cadence of grouped schedules.';

-- Order overlapping work, including automatic requests created before market grouping.
create or replace function public.claim_refresh_request(claiming_worker_id text)
returns setof public.refresh_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_id uuid;
  claimed_row public.refresh_requests%rowtype;
  runtime public.ingestion_runtime_config%rowtype;
begin
  if nullif(btrim(claiming_worker_id), '') is null then
    raise exception using errcode = '22023', message = 'Worker id is required';
  end if;

  select * into strict runtime from public.ingestion_runtime_config where singleton;

  update public.provider_sync_runs
  set status = 'failed',
      finished_at = now(),
      error_message = 'Execution lease expired',
      metadata = metadata || jsonb_build_object('leaseExpired', true)
  where status = 'running'
    and started_at < now() - make_interval(mins => runtime.running_timeout_minutes);

  update public.refresh_requests
  set status = case
        when attempt_count < runtime.refresh_request_max_attempts
          then 'PENDING'::public.refresh_request_status
        else 'FAILED'::public.refresh_request_status
      end,
      started_at = case
        when attempt_count < runtime.refresh_request_max_attempts then null
        else started_at
      end,
      finished_at = case
        when attempt_count < runtime.refresh_request_max_attempts then null
        else now()
      end,
      worker_id = case
        when attempt_count < runtime.refresh_request_max_attempts then null
        else worker_id
      end,
      next_attempt_at = now(),
      error_message = 'Worker lease expired'
  where status = 'RUNNING'
    and started_at < now() - make_interval(mins => runtime.running_timeout_minutes);

  select request.id into target_id
  from public.refresh_requests request
  join public.retailers retailer on retailer.id = request.retailer_id
  where request.status = 'PENDING'
    and request.next_attempt_at <= now()
    and retailer.operational_status <> 'DISABLED'
    and not (
      request.requested_by = 'scheduler'
      and exists (
        select 1
        from public.refresh_requests other
        left join public.retailer_market_postal_codes other_mapping
          on other_mapping.retailer_id = other.retailer_id
          and other_mapping.postal_code = other.postal_code
        left join public.retailer_market_postal_codes request_mapping
          on request_mapping.retailer_id = request.retailer_id
          and request_mapping.postal_code = request.postal_code
        where other.retailer_id = request.retailer_id
          and (other.postal_code = request.postal_code
            or retailer.code = 'EROSKI'
            or (retailer.code = 'MERCADONA' and other_mapping.market_id = request_mapping.market_id))
          and (
            (request.request_type = 'PRICE_REFRESH' and other.request_type = 'CATALOG_SYNC'
              and (other.status = 'RUNNING'
                or (other.status = 'PENDING' and other.next_attempt_at <= now())))
            or (other.request_type = request.request_type and other.requested_by = 'scheduler'
              and (other.status = 'RUNNING' or (other.status = 'PENDING'
                and (other.requested_at, other.id) < (request.requested_at, request.id))))
          )
      )
    )
  order by request.requested_at, request.id
  for update of request skip locked
  limit 1;

  if target_id is null then
    return;
  end if;

  update public.refresh_requests
  set status = 'RUNNING',
      started_at = now(),
      worker_id = claiming_worker_id,
      attempt_count = attempt_count + 1,
      error_message = null
  where id = target_id
  returning * into claimed_row;

  perform private.write_admin_audit(
    claiming_worker_id, 'refresh.started', 'refresh_request', claimed_row.id::text,
    jsonb_build_object('status', 'PENDING'),
    jsonb_build_object('status', claimed_row.status, 'attemptCount', claimed_row.attempt_count)
  );
  return next claimed_row;
end;
$$;
