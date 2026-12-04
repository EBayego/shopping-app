-- Serialize eligibility decisions and subscription updates for the same actor.
create or replace function private.require_premium(actor uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare enabled boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended(actor::text, 43));
  select enforcement_enabled into enabled from private.premium_policy where singleton for share;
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
create function private.lock_billing_actor()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.actor_id::text, 43));
  return new;
end;
$$;
create trigger lock_billing_actor_before_write before insert or update on private.billing_subscriptions
  for each row execute function private.lock_billing_actor();

-- Keep the free mode bounded even if no billing provider/repair job is configured.
create function private.prune_voice_request_window()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from private.premium_voice_requests where request_id in (
    select request_id from private.premium_voice_requests where created_at < now() - interval '7 days'
      order by created_at limit 20 for update skip locked
  );
  return null;
end;
$$;
create trigger prune_voice_request_window_after_insert after insert on private.premium_voice_requests
  for each row execute function private.prune_voice_request_window();
revoke all on function private.require_premium(uuid), private.lock_billing_actor(), private.prune_voice_request_window()
  from public, anon, authenticated;
