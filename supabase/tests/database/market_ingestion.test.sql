begin;

select plan(17);

select is(
  private.offer_freshness('2026-11-01 12:00:00.001+00', '2026-11-15 12:00:00+00'),
  'FRESH', 'a price just under fourteen days is fresh'
);
select is(
  private.offer_freshness('2026-11-01 12:00:00+00', '2026-11-15 12:00:00+00'),
  'STALE', 'a price exactly fourteen days old is stale'
);
select is(
  private.offer_freshness('2026-10-16 12:00:00.001+00', '2026-11-15 12:00:00+00'),
  'STALE', 'a price just under thirty days is stale'
);
select is(
  private.offer_freshness('2026-10-16 12:00:00+00', '2026-11-15 12:00:00+00'),
  'VERY_STALE', 'a price exactly thirty days old is very stale'
);

delete from public.refresh_requests;
delete from public.provider_job_schedules;
delete from public.retailer_market_postal_codes;

insert into public.retailer_markets (retailer_id, external_id, metadata)
select retailer.id, fixture.external_id, fixture.metadata::jsonb
from public.retailers retailer
join (values
  ('MERCADONA', 'warehouse:test-a', '{}'),
  ('MERCADONA', 'warehouse:test-b', '{}'),
  ('EROSKI', 'shop-ref:test-public', '{"marketResolution":"public-default"}'),
  ('ALCAMPO', 'test-region', '{}'),
  ('DIA', 'test-store', '{}')
) fixture(code, external_id, metadata) on retailer.code = fixture.code;

insert into public.retailer_market_postal_codes (retailer_id, market_id, postal_code)
select market.retailer_id, market.id, fixture.postal_code
from public.retailer_markets market
join (values
  ('warehouse:test-a', '51001'), ('warehouse:test-a', '51002'),
  ('warehouse:test-b', '51003'), ('test-region', '51001'), ('test-region', '51002'),
  ('test-store', '51001'), ('test-store', '51002')
) fixture(external_id, postal_code) using (external_id);

insert into public.retailer_products (retailer_id, market_id, external_id, name, observed_at, last_seen_at)
select retailer_id, id, 'test-sku', 'Test SKU', now(), now()
from public.retailer_markets where external_id in ('warehouse:test-a', 'warehouse:test-b', 'shop-ref:test-public');

select is((select enqueued_count from public.dispatch_due_provider_jobs()), 11, 'dispatches all eligible logical scopes');
select is(
  (select count(*) from public.refresh_requests join public.retailers on retailers.id = retailer_id
   where code = 'MERCADONA' and request_type = 'CATALOG_SYNC'),
  2::bigint, 'three Mercadona postal codes in two warehouses produce two catalog jobs'
);
select is(
  (select count(*) from public.refresh_requests join public.retailers on retailers.id = retailer_id
   where code = 'MERCADONA' and request_type = 'PRICE_REFRESH'),
  2::bigint, 'Mercadona price refresh is also deduplicated by warehouse'
);
select is(
  (select count(*) from public.refresh_requests join public.retailers on retailers.id = retailer_id
   where code = 'EROSKI'),
  1::bigint, 'Eroski boots its public market once for all postal codes'
);
select is(
  (select count(*) from public.refresh_requests join public.retailers on retailers.id = retailer_id
   where code in ('DIA', 'ALCAMPO') and request_type = 'CATALOG_SYNC'),
  6::bigint, 'DIA and Alcampo retain independent postal coverage'
);
select is((select enqueued_count from public.dispatch_due_provider_jobs()), 0, 'grouped schedules advance together');

insert into public.product_offers (retailer_id, market_id, retailer_product_id, normal_price, available, observed_at)
select retailer_id, market_id, id, 1.25, true, now()
from public.retailer_products where external_id = 'test-sku'
  and market_id = (select id from public.retailer_markets where external_id = 'shop-ref:test-public');

insert into public.provider_sync_runs (retailer_id, market_id, sync_type)
select retailer_id, id, 'catalog_sync' from public.retailer_markets where external_id = 'shop-ref:test-public';

update public.provider_sync_runs
set status = 'succeeded', finished_at = now(), products_seen = 1, offers_seen = 1,
    metadata = '{"fullCatalog":true}'
where market_id = (select id from public.retailer_markets where external_id = 'shop-ref:test-public');

select is(
  (select count(*) from public.retailer_market_postal_codes
   where market_id = (select id from public.retailer_markets where external_id = 'shop-ref:test-public')),
  3::bigint, 'the completed Eroski catalog is available for all discovered codes on the same tick'
);

delete from public.refresh_requests;
insert into public.retailer_market_postal_codes (retailer_id, market_id, postal_code)
select retailer_id, id, '51004' from public.retailer_markets where external_id = 'test-store';
select * from public.dispatch_due_provider_jobs();
select is(
  (select count(*) from public.retailer_market_postal_codes
   where postal_code = '51004' and market_id = (select id from public.retailer_markets where external_id = 'shop-ref:test-public')),
  1::bigint, 'a newly discovered code can use the existing public shop'
);
select is(
  (select count(*) from public.refresh_requests join public.retailers on retailers.id = retailer_id
   where code = 'EROSKI' and request_type = 'CATALOG_SYNC'),
  0::bigint, 'a new postal code does not trigger an early Eroski catalog job'
);

delete from public.refresh_requests;
update public.retailer_market_postal_codes set verified_at = now() - interval '7 days'
where postal_code = '51002' and market_id = (select id from public.retailer_markets where external_id = 'warehouse:test-a');
update public.provider_job_schedules set next_run_at = now()
where postal_code = '51002' and request_type = 'CATALOG_SYNC'
  and retailer_id = (select id from public.retailers where code = 'MERCADONA');

select is((select enqueued_count from public.dispatch_due_provider_jobs()), 1, 'an expired Mercadona association is checked independently');
select ok(
  (select metadata ? 'coverageSince' from public.refresh_requests where postal_code = '51002'),
  'a warehouse verification can reuse a recent full catalog after resolving the postal code'
);

insert into public.refresh_requests (retailer_id, request_type, postal_code, requested_by, requested_at)
select id, 'PRICE_REFRESH', '51001', 'scheduler', now() - interval '1 minute'
from public.retailers where code = 'MERCADONA';
select is(
  (select request_type::text from public.claim_refresh_request('test:catalog')),
  'CATALOG_SYNC', 'equivalent catalog takes priority over an older scheduled price job'
);
insert into public.refresh_requests (retailer_id, request_type, postal_code, requested_by)
select id, 'CATALOG_SYNC', '51001', 'scheduler' from public.retailers where code = 'MERCADONA';
select is(
  (select count(*) from public.claim_refresh_request('test:parallel')),
  0::bigint, 'a parallel worker waits before claiming equivalent catalog or price work'
);

select * from finish();
rollback;
