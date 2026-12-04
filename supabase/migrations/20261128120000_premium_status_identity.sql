-- Bind each response to its authenticated identity, including responses in flight during logout.
create or replace function public.get_premium_status()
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
  return jsonb_build_object('actorId', auth.uid(),
    'enforcementEnabled', policy.enforcement_enabled, 'policyVersion', policy.version,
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
