import { isRecord, VoiceHttpError } from "./voice-http.ts";

export type BillingEnvironment = "sandbox" | "production";
export const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export interface BillingSnapshot {
  actorId: string;
  environment: BillingEnvironment;
  snapshotAt: string;
  active: boolean;
  periodStart: string | null;
  periodEnd: string | null;
  validUntil: string | null;
  productId: string | null;
  store: string | null;
  ownershipConflict: boolean;
}
export interface BillingEvent {
  id: string;
  environment: BillingEnvironment;
  actors: string[];
}
function date(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)))
    throw new VoiceHttpError(
      503,
      "El proveedor de compras devolvió una fecha no válida.",
    );
  return new Date(value).toISOString();
}

// RevenueCat REST v1 customer-info-model. Never infer access from a client receipt or webhook event type.
export function parseBillingSnapshot(
  value: unknown,
  actorId: string,
  environment: BillingEnvironment,
  entitlementId: string,
  products: readonly string[],
  now = Date.now(),
): BillingSnapshot {
  if (
    !isRecord(value) ||
    typeof value.request_date_ms !== "number" ||
    !Number.isFinite(value.request_date_ms) ||
    value.request_date_ms > now + 300_000 ||
    !isRecord(value.subscriber) ||
    !isRecord(value.subscriber.entitlements) ||
    !isRecord(value.subscriber.subscriptions) ||
    typeof value.subscriber.original_app_user_id !== "string"
  )
    throw new VoiceHttpError(
      503,
      "No se pudo verificar el estado de la suscripción.",
    );
  const subscriber = value.subscriber;
  const entitlements = subscriber.entitlements;
  const subscriptions = subscriber.subscriptions;
  const originalId = subscriber.original_app_user_id;
  if (
    !isRecord(entitlements) ||
    !isRecord(subscriptions) ||
    typeof originalId !== "string"
  )
    throw new VoiceHttpError(
      503,
      "No se pudo verificar el estado de la suscripción.",
    );
  const entitlement = entitlements[entitlementId];
  const snapshot: BillingSnapshot = {
    actorId,
    environment,
    snapshotAt: new Date(value.request_date_ms).toISOString(),
    active: false,
    periodStart: null,
    periodEnd: null,
    validUntil: null,
    productId: null,
    store: null,
    ownershipConflict: false,
  };
  if (entitlement === undefined) return snapshot;
  if (
    !isRecord(entitlement) ||
    typeof entitlement.product_identifier !== "string"
  )
    throw new VoiceHttpError(
      503,
      "No se pudo verificar el permiso de la suscripción.",
    );
  const subscription = subscriptions[entitlement.product_identifier];
  if (!isRecord(subscription))
    throw new VoiceHttpError(503, "No se pudo verificar la compra.");
  snapshot.ownershipConflict =
    originalId.toLowerCase() !== actorId.toLowerCase();
  snapshot.periodStart = date(subscription.purchase_date);
  snapshot.periodEnd = date(subscription.expires_date);
  const grace = date(
    subscription.grace_period_expires_date ??
      entitlement.grace_period_expires_date,
  );
  snapshot.validUntil =
    grace && (!snapshot.periodEnd || grace > snapshot.periodEnd)
      ? grace
      : snapshot.periodEnd;
  snapshot.productId = entitlement.product_identifier;
  snapshot.store =
    typeof subscription.store === "string" ? subscription.store : null;
  snapshot.active =
    !snapshot.ownershipConflict &&
    products.includes(snapshot.productId) &&
    subscription.is_sandbox === (environment === "sandbox") &&
    (snapshot.store === "app_store" || snapshot.store === "play_store") &&
    (subscription.ownership_type === undefined ||
      subscription.ownership_type === "PURCHASED") &&
    subscription.refunded_at == null &&
    snapshot.periodStart !== null &&
    snapshot.periodEnd !== null &&
    snapshot.validUntil !== null &&
    Date.parse(snapshot.periodStart) <= now &&
    Date.parse(snapshot.periodEnd) > Date.parse(snapshot.periodStart) &&
    Date.parse(snapshot.validUntil) > now;
  return snapshot;
}

export function parseBillingEvent(
  value: unknown,
  environment: BillingEnvironment,
): BillingEvent | null {
  if (!isRecord(value) || !isRecord(value.event))
    throw new VoiceHttpError(400, "Evento no válido.");
  const event = value.event;
  if (
    typeof event.id !== "string" ||
    !event.id ||
    event.id.length > 200 ||
    typeof event.type !== "string"
  )
    throw new VoiceHttpError(400, "Evento no válido.");
  if (event.type === "TEST" || event.environment !== environment.toUpperCase())
    return null;
  const identities =
    event.type === "TRANSFER"
      ? [
          ...(Array.isArray(event.transferred_from)
            ? event.transferred_from
            : []),
          ...(Array.isArray(event.transferred_to) ? event.transferred_to : []),
        ]
      : [event.app_user_id];
  const actors = [
    ...new Set(
      identities
        .filter(
          (identity): identity is string =>
            typeof identity === "string" && UUID.test(identity),
        )
        .map((identity) => identity.toLowerCase()),
    ),
  ];
  if (actors.length > 100)
    throw new VoiceHttpError(400, "Demasiadas identidades en el evento.");
  return { id: event.id, environment, actors };
}
