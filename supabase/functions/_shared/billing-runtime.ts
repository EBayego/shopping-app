import { createClient } from "npm:@supabase/supabase-js@2.112.2";
import { VoiceHttpError } from "./voice-http.ts";
import type { BillingDependencies } from "./billing-handlers.ts";

function client() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key)
    throw new VoiceHttpError(
      503,
      "El servicio de compras no está configurado.",
    );
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) =>
        fetch(input, { ...init, signal: AbortSignal.timeout(10_000) }),
    },
  });
}
async function rpc(name: string, args: Record<string, unknown> = {}) {
  const result = await client().rpc(name, args);
  if (result.error)
    throw new VoiceHttpError(
      503,
      "No se pudo actualizar el estado de compras.",
    );
  return result.data as unknown;
}
export const billingDependencies: BillingDependencies = {
  env: (key) => Deno.env.get(key),
  fetch: globalThis.fetch,
  async authenticate(request) {
    const authorization = request.headers.get("authorization");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (serviceKey && authorization === `Bearer ${serviceKey}`)
      return { service: true };
    if (!authorization?.startsWith("Bearer "))
      throw new VoiceHttpError(401, "Inicia sesión para gestionar Premium.");
    const result = await client().auth.getUser(authorization.slice(7));
    if (result.error || !result.data.user)
      throw new VoiceHttpError(401, "Inicia sesión para gestionar Premium.");
    return {
      service: false,
      actorId: result.data.user.id,
      linked: result.data.user.is_anonymous === false,
    };
  },
  async record(snapshot) {
    await rpc("record_billing_snapshot", {
      actor_id: snapshot.actorId,
      billing_environment: snapshot.environment,
      snapshot_at: snapshot.snapshotAt,
      active: snapshot.active,
      period_start: snapshot.periodStart,
      period_end: snapshot.periodEnd,
      valid_until: snapshot.validUntil,
      product_id: snapshot.productId,
      store: snapshot.store,
    });
  },
  async enqueue(event) {
    await rpc("enqueue_billing_event", {
      event_id: event.id,
      billing_environment: event.environment,
      actors: event.actors,
    });
  },
  async claim(actorId) {
    return (
      (await rpc("claim_billing_reconciliation", { actor_id: actorId })) ===
      true
    );
  },
  async targets(mode) {
    const result = await rpc("billing_reconciliation_targets", {
      billing_environment: mode,
    });
    if (!Array.isArray(result))
      throw new VoiceHttpError(503, "No se pudo recuperar la cola de compras.");
    return result.map((row: unknown) => {
      if (
        typeof row !== "object" ||
        row === null ||
        !("actor_id" in row) ||
        typeof row.actor_id !== "string"
      )
        throw new VoiceHttpError(
          503,
          "No se pudo recuperar la cola de compras.",
        );
      return row.actor_id;
    });
  },
  async cleanup() {
    await rpc("cleanup_billing_history");
  },
};
