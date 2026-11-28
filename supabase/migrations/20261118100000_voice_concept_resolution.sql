-- Voice/text concept resolution must abstain on competing concepts and respect
-- the existing exclusions. Keep the RPC/trigger contract and all existing rows.
create or replace function private.resolve_product_concept(normalized_query text)
returns table (product_concept_id uuid, method text, score numeric)
language sql
stable
set search_path = ''
as $$
  with normalized as (
    select private.normalize_catalog_search_text(normalized_query) as value
  ), candidates as (
    select concept.id,
      case
        when concept.normalized_name = normalized.value then 1::numeric
        when exists (
          select 1 from unnest(concept.aliases) alias
          where private.normalize_catalog_search_text(alias) = normalized.value
        ) then 0.99::numeric
        else greatest(
          extensions.strict_word_similarity(normalized.value, concept.normalized_name)::numeric,
          coalesce((select max(extensions.strict_word_similarity(normalized.value, private.normalize_catalog_search_text(alias)))::numeric
                    from unnest(concept.aliases) alias), 0)
        )
      end as candidate_score,
      case
        when concept.normalized_name = normalized.value then 'EXACT_NAME'
        when exists (
          select 1 from unnest(concept.aliases) alias
          where private.normalize_catalog_search_text(alias) = normalized.value
        ) then 'EXACT_ALIAS'
        else 'TEXT_SIMILARITY'
      end as candidate_method
    from public.product_concepts concept cross join normalized
    where normalized.value <> '' and not exists (
      select 1 from unnest(concept.excluded_terms) term
      where private.catalog_text_contains(normalized.value, term)
    )
  ), ranked as (
    select *, row_number() over (order by candidate_score desc, id) as candidate_rank,
      lead(candidate_score) over (order by candidate_score desc, id) as runner_up
    from candidates
  )
  select id, candidate_method, candidate_score from ranked
  where candidate_rank = 1 and candidate_score >= 0.8
    and (runner_up is null or candidate_score - runner_up >= 0.08)
  order by candidate_score desc, id
  limit 1;
$$;
