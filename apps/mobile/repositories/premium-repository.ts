import { getSupabaseClient } from "../services/supabase";
import type { PremiumStatus } from "../features/premium/types";

export function parsePremiumStatus(value: unknown): PremiumStatus {
  if (typeof value !== "object" || value === null)
    throw new Error("No se pudo comprobar Premium.");
  const row = value as Record<string, unknown>;
  if (typeof row.actorId !== "string" || !row.actorId)
    throw new Error("No se pudo comprobar la identidad de Premium.");
  for (const key of [
    "enforcementEnabled",
    "active",
    "accountLinked",
    "canUseAi",
    "canUseTemplates",
    "hasSubscription",
    "verificationRequired",
  ])
    if (typeof row[key] !== "boolean")
      throw new Error("El estado de Premium no es válido.");
  for (const key of ["aiMonthlyLimit", "aiRemaining"])
    if (
      row[key] !== null &&
      (typeof row[key] !== "number" ||
        !Number.isInteger(row[key]) ||
        row[key] < 0)
    )
      throw new Error("La cuota de Premium no es válida.");
  if (
    typeof row.policyVersion !== "number" ||
    !Number.isInteger(row.policyVersion) ||
    (row.periodEnd !== null &&
      (typeof row.periodEnd !== "string" ||
        !Number.isFinite(Date.parse(row.periodEnd))))
  )
    throw new Error("El estado de Premium no es válido.");
  return row as unknown as PremiumStatus;
}
export async function getPremiumStatus(
  expectedActorId?: string,
): Promise<PremiumStatus> {
  const result = await getSupabaseClient().rpc("get_premium_status");
  if (result.error) throw result.error;
  const status = parsePremiumStatus(result.data);
  if (expectedActorId !== undefined && status.actorId !== expectedActorId)
    throw new Error("La cuenta ha cambiado. Actualiza el estado de Premium.");
  return status;
}
export async function reconcilePremiumPurchase(): Promise<void> {
  const result = await getSupabaseClient().functions.invoke<unknown>(
    "billing-reconcile",
    { body: {}, timeout: 30_000 },
  );
  if (result.error) {
    const failure: unknown = result.error;
    const context =
      typeof failure === "object" && failure !== null && "context" in failure
        ? failure.context
        : undefined;
    if (context instanceof Response) {
      const body: unknown = await context.json().catch(() => null);
      if (
        typeof body === "object" &&
        body !== null &&
        "error" in body &&
        typeof body.error === "string"
      )
        throw new Error(body.error);
    }
    throw new Error(
      "La compra aún no se ha podido verificar. Actualiza el estado; no necesitas volver a comprar.",
    );
  }
}
