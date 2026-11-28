update private.offer_freshness_policy
set stale_after = interval '14 days',
    very_stale_after = interval '30 days',
    updated_at = now()
where singleton;
