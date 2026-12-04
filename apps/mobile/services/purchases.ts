import { Platform } from "react-native";
import type { PurchasesPackage } from "react-native-purchases";
import { getPremiumStatus } from "../repositories/premium-repository";
import { getSupabaseClient } from "./supabase";

// Load the native SDK only when managing purchases, so the free app needs no billing setup.
let tasks: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = tasks.then(task, task);
  tasks = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}
async function assertIdentity(userId: string) {
  const { data, error } = await getSupabaseClient().auth.getSession();
  if (
    error ||
    data.session?.user.id !== userId ||
    data.session.user.is_anonymous !== false
  )
    throw new Error("Vincula tu cuenta en Ajustes antes de gestionar compras.");
}
async function sdk(userId: string) {
  await assertIdentity(userId);
  const key =
    Platform.OS === "ios"
      ? process.env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY
      : Platform.OS === "android"
        ? process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY
        : undefined;
  if (!key?.trim())
    throw new Error("Las compras aún no están disponibles en esta versión.");
  const { default: purchases } = await import("react-native-purchases");
  if (!(await purchases.isConfigured()))
    purchases.configure({ apiKey: key.trim(), appUserID: userId });
  else if ((await purchases.getAppUserID()) !== userId)
    await purchases.logIn(userId);
  await assertIdentity(userId);
  return purchases;
}
export function getMonthlyOffering(userId: string): Promise<PurchasesPackage> {
  return serial(async () => {
    const purchases = await sdk(userId);
    const offering = (await purchases.getOfferings()).current?.monthly;
    if (!offering || offering.product.subscriptionPeriod !== "P1M")
      throw new Error(
        "El plan mensual todavía no está disponible en la tienda.",
      );
    return offering;
  });
}
export function purchaseMonthly(
  userId: string,
  offering: PurchasesPackage,
): Promise<void> {
  return serial(async () => {
    const purchases = await sdk(userId);
    const status = await getPremiumStatus(userId);
    if (!status.enforcementEnabled)
      throw new Error(
        "Estas funciones están disponibles gratis. No necesitas suscribirte.",
      );
    if (status.active || status.verificationRequired)
      throw new Error(
        "Actualiza o gestiona tu suscripción existente antes de comprar.",
      );
    if (offering.product.subscriptionPeriod !== "P1M")
      throw new Error("El producto no corresponde a una suscripción mensual.");
    const customer = await purchases.getCustomerInfo();
    if (Object.keys(customer.entitlements.active).length > 0)
      throw new Error(
        "La tienda ya tiene una compra activa. Restaura o actualiza el estado; no necesitas volver a comprar.",
      );
    await assertIdentity(userId);
    try {
      await purchases.purchasePackage(offering);
    } catch (failure) {
      if (
        typeof failure === "object" &&
        failure !== null &&
        "code" in failure &&
        failure.code === purchases.PURCHASES_ERROR_CODE.PAYMENT_PENDING_ERROR
      )
        throw Object.assign(
          new Error(
            "La compra está pendiente de confirmación en la tienda. No vuelvas a comprar.",
          ),
          { code: "PURCHASE_PENDING" },
        );
      throw failure;
    }
  });
}
export function restorePurchases(userId: string): Promise<void> {
  return serial(async () => {
    await (await sdk(userId)).restorePurchases();
  });
}
export function managePurchases(userId: string): Promise<void> {
  return serial(async () => {
    await (await sdk(userId)).showManageSubscriptions();
  });
}
