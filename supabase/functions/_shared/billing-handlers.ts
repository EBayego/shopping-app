import {
  isRecord,
  jsonResponse,
  readBoundedBody,
  VoiceHttpError,
} from "./voice-http.ts";
import {
  parseBillingEvent,
  parseBillingSnapshot,
  type BillingEnvironment,
  type BillingEvent,
  type BillingSnapshot,
} from "./billing-core.ts";

export interface BillingDependencies {
  env: (key: string) => string | undefined;
  fetch: typeof fetch;
  authenticate: (
    request: Request,
  ) => Promise<
    { service: true } | { service: false; actorId: string; linked: boolean }
  >;
  record: (snapshot: BillingSnapshot) => Promise<void>;
  enqueue: (event: BillingEvent) => Promise<void>;
  claim: (actorId: string) => Promise<boolean>;
  targets: (environment: BillingEnvironment) => Promise<string[]>;
  cleanup: () => Promise<void>;
}
function environment(deps: BillingDependencies): BillingEnvironment {
  const value = deps.env("BILLING_ENVIRONMENT");
  if (value !== "sandbox" && value !== "production")
    throw new VoiceHttpError(
      503,
      "El servicio de compras no está configurado.",
    );
  return value;
}
async function body(request: Request): Promise<unknown> {
  try {
    return JSON.parse(
      new TextDecoder().decode(await readBoundedBody(request, 64_000)),
    ) as unknown;
  } catch (error) {
    if (error instanceof VoiceHttpError) throw error;
    throw new VoiceHttpError(400, "JSON no válido.");
  }
}
async function reconcile(
  deps: BillingDependencies,
  actorId: string,
  mode: BillingEnvironment,
): Promise<BillingSnapshot> {
  const key = deps.env("REVENUECAT_SECRET_API_KEY")?.trim();
  const entitlement = deps.env("REVENUECAT_ENTITLEMENT_ID")?.trim();
  const products = deps
    .env("REVENUECAT_PRODUCT_IDS")
    ?.split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (!key || !entitlement || !products?.length)
    throw new VoiceHttpError(
      503,
      "El servicio de compras no está configurado.",
    );
  const response = await deps.fetch(
    `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(actorId)}`,
    {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok)
    throw new VoiceHttpError(
      503,
      "No se pudo verificar la suscripción. Reintenta más tarde.",
    );
  const value: unknown = await response.json();
  const snapshot = parseBillingSnapshot(
    value,
    actorId,
    mode,
    entitlement,
    products,
  );
  await deps.record(snapshot);
  return snapshot;
}
function handler(process: (request: Request) => Promise<Response>) {
  return async (request: Request): Promise<Response> => {
    if (request.method === "OPTIONS") return jsonResponse({}, 200);
    if (request.method !== "POST")
      return jsonResponse({ error: "Método no permitido." }, 405);
    try {
      return await process(request);
    } catch (error) {
      if (error instanceof VoiceHttpError)
        return jsonResponse({ error: error.message }, error.status);
      // Do not log provider bodies, credentials or customer identities.
      return jsonResponse(
        { error: "No se pudo actualizar la suscripción. Reintenta." },
        503,
      );
    }
  };
}
async function reconcileBatch(
  deps: BillingDependencies,
  actors: string[],
  mode: BillingEnvironment,
): Promise<number> {
  let next = 0;
  let failed = 0;
  await Promise.all(
    Array.from({ length: Math.min(5, actors.length) }, async () => {
      while (next < actors.length) {
        const actor = actors[next++];
        if (!actor) continue;
        try {
          await reconcile(deps, actor, mode);
        } catch {
          failed += 1;
        }
      }
    }),
  );
  return failed;
}
export function createBillingReconcileHandler(deps: BillingDependencies) {
  return handler(async (request) => {
    const identity = await deps.authenticate(request);
    const input = await body(request);
    if (!isRecord(input) || Object.keys(input).some((key) => key !== "repair"))
      throw new VoiceHttpError(400, "Petición no válida.");
    const mode = environment(deps);
    if (identity.service) {
      if (input.repair !== true)
        throw new VoiceHttpError(400, "Indica la operación de reparación.");
      const targets = await deps.targets(mode);
      const failed = await reconcileBatch(deps, targets, mode);
      await deps.cleanup();
      return jsonResponse(
        { processed: targets.length - failed, failed },
        failed ? 503 : 200,
      );
    }
    if (input.repair !== undefined)
      throw new VoiceHttpError(403, "Operación reservada al servidor.");
    if (!identity.linked)
      throw new VoiceHttpError(
        403,
        "Vincula tu cuenta antes de restaurar compras.",
      );
    if (!(await deps.claim(identity.actorId)))
      throw new VoiceHttpError(
        429,
        "Espera unos segundos antes de actualizar de nuevo.",
      );
    const snapshot = await reconcile(deps, identity.actorId, mode);
    if (snapshot.ownershipConflict)
      throw new VoiceHttpError(
        409,
        "La compra pertenece a otra cuenta. Inicia sesión con la cuenta original.",
      );
    return jsonResponse({ verified: true }, 200);
  });
}
export function createBillingWebhookHandler(deps: BillingDependencies) {
  return handler(async (request) => {
    const secret = deps.env("REVENUECAT_WEBHOOK_AUTHORIZATION")?.trim();
    if (!secret)
      throw new VoiceHttpError(
        503,
        "El servicio de compras no está configurado.",
      );
    if (request.headers.get("authorization") !== secret)
      throw new VoiceHttpError(401, "Evento no autorizado.");
    const mode = environment(deps);
    const event = parseBillingEvent(await body(request), mode);
    if (!event) return jsonResponse({ ignored: true }, 200);
    await deps.enqueue(event); // Persist before any external request; failed deliveries remain repairable.
    // Fetch only known, linked accounts retained in the inbox, never arbitrary provider aliases.
    const failed = await reconcileBatch(deps, await deps.targets(mode), mode);
    if (failed)
      throw new VoiceHttpError(
        503,
        "El evento está guardado y pendiente de verificación.",
      );
    return jsonResponse({ received: true }, 200);
  });
}
