import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Text } from "react-native";
import type { PurchasesPackage } from "react-native-purchases";
import { AppButton } from "../components/app-button";
import { Screen } from "../components/screen";
import { useSession } from "../features/auth/session-provider";
import { usePremium } from "../features/premium/premium-context";
import { useTheme } from "../features/theme/theme-context";
import { getErrorMessage } from "../lib/errors";
import {
  getMonthlyOffering,
  managePurchases,
  purchaseMonthly,
  restorePurchases,
} from "../services/purchases";
import { reconcilePremiumPurchase } from "../repositories/premium-repository";

export default function PremiumScreen() {
  const premium = usePremium();
  const session = useSession();
  const { colors } = useTheme();
  const [offering, setOffering] = useState<PurchasesPackage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [awaitingVerification, setAwaitingVerification] = useState(false);
  const running = useRef(false);
  const userId = session.status === "ready" ? session.session.user.id : "";
  const status = premium.status;
  useEffect(() => {
    setAwaitingVerification(false);
  }, [userId]);
  const setBusy = premium.setBillingBusy;
  useEffect(() => {
    let cancelled = false;
    setOffering(null);
    setError(null);
    setNotice(null);
    if (
      status?.enforcementEnabled &&
      status.accountLinked &&
      !status.active &&
      !status.verificationRequired
    )
      void getMonthlyOffering(userId)
        .then((value) => {
          if (!cancelled) setOffering(value);
        })
        .catch((failure: unknown) => {
          if (!cancelled) setError(getErrorMessage(failure));
        });
    return () => {
      cancelled = true;
    };
  }, [
    userId,
    status?.enforcementEnabled,
    status?.accountLinked,
    status?.active,
    status?.verificationRequired,
  ]);
  useEffect(() => () => setBusy(false), [setBusy]);
  const run = async (action: "purchase" | "restore" | "refresh" | "manage") => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (action === "manage") {
        await managePurchases(userId);
        return;
      }
      if (action === "purchase") {
        const current = await premium.refresh();
        if (!current.enforcementEnabled) {
          setNotice("Estas funciones están disponibles gratis.");
          return;
        }
        if (!offering)
          throw new Error("No se pudo cargar el plan de la tienda.");
        await purchaseMonthly(userId, offering);
        setAwaitingVerification(true);
      }
      if (action === "restore") await restorePurchases(userId);
      if (
        action !== "refresh" ||
        (status?.enforcementEnabled && status.accountLinked) ||
        status?.hasSubscription
      )
        await reconcilePremiumPurchase();
      const current = await premium.refresh();
      setNotice(
        !current.enforcementEnabled
          ? "Estas funciones están disponibles gratis."
          : current.active
            ? "Tu suscripción está verificada y lista para usar."
            : "No hay una suscripción activa verificada. Si acabas de comprar, espera unos segundos y actualiza el estado; no vuelvas a comprar.",
      );
    } catch (failure) {
      if (
        typeof failure === "object" &&
        failure !== null &&
        "code" in failure &&
        failure.code === "PURCHASE_PENDING"
      ) {
        setAwaitingVerification(true);
        setNotice(
          "La compra está pendiente de confirmación en la tienda. Actualiza el estado más tarde; no necesitas volver a comprar.",
        );
      } else if (
        typeof failure === "object" &&
        failure !== null &&
        "userCancelled" in failure &&
        failure.userCancelled === true
      )
        setNotice("Compra cancelada.");
      else setError(getErrorMessage(failure));
      await premium.refresh().catch(() => undefined);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return (
    <Screen>
      <Text
        accessibilityRole="header"
        style={{ color: colors.text, fontSize: 24, fontWeight: "700" }}
      >
        Premium
      </Text>
      {premium.isLoading ? (
        <Text style={{ color: colors.muted }}>Comprobando el acceso…</Text>
      ) : null}
      {premium.error ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {getErrorMessage(premium.error)}
        </Text>
      ) : null}
      {status && !status.enforcementEnabled ? (
        <Text style={{ color: colors.text }}>
          La IA y las plantillas están disponibles gratis. No necesitas
          contratar un plan.
        </Text>
      ) : null}
      {status?.enforcementEnabled ? (
        <>
          <Text style={{ color: colors.text }}>
            Interpreta tu compra con IA y guarda o reutiliza plantillas. Tu
            grupo conserva el acceso a las listas y productos compartidos.
          </Text>
          <Text style={{ color: colors.text }}>
            Incluye {status.aiMonthlyLimit} interpretaciones por período
            mensual. Los intentos enviados a IA cuentan aunque la respuesta
            falle; repetir una misma solicitud técnica no descuenta dos veces.
          </Text>
          {status.active ? (
            <Text style={{ color: colors.text }}>
              Premium activo · {status.aiRemaining} interpretaciones
              disponibles.
              {status.periodEnd
                ? ` Vigente hasta ${new Date(status.periodEnd).toLocaleDateString()}.`
                : ""}
            </Text>
          ) : null}
          {status.verificationRequired ? (
            <Text style={{ color: colors.muted }}>
              Necesitamos actualizar la verificación de tu suscripción. No
              vuelvas a comprar.
            </Text>
          ) : null}
          {!status.accountLinked ? (
            <>
              <Text style={{ color: colors.text }}>
                Vincula tu cuenta con Google o Apple para conservar y restaurar
                tu suscripción.
              </Text>
              <AppButton
                tone="secondary"
                onPress={() => router.push("/settings")}
              >
                Vincular mi cuenta
              </AppButton>
            </>
          ) : null}
          {offering && !status.active && !status.verificationRequired ? (
            <>
              <Text style={{ color: colors.text }}>
                {offering.product.priceString} al mes. Renovación automática;
                puedes cancelarla desde la tienda.
              </Text>
              <AppButton
                disabled={
                  premium.billingBusy ||
                  !status.accountLinked ||
                  awaitingVerification
                }
                loading={premium.billingBusy}
                onPress={() => void run("purchase")}
              >
                Suscribirme por {offering.product.priceString} al mes
              </AppButton>
            </>
          ) : null}
        </>
      ) : null}
      {status?.accountLinked &&
      (status.enforcementEnabled || status.hasSubscription) ? (
        <>
          <AppButton
            tone="secondary"
            disabled={premium.billingBusy}
            onPress={() => void run("restore")}
          >
            Restaurar compras
          </AppButton>
          <AppButton
            tone="secondary"
            disabled={premium.billingBusy}
            onPress={() => void run("manage")}
          >
            Gestionar suscripción en la tienda
          </AppButton>
        </>
      ) : null}
      <AppButton
        tone="secondary"
        disabled={premium.billingBusy}
        onPress={() => void run("refresh")}
      >
        Actualizar estado
      </AppButton>
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>
          {notice}
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {error}
        </Text>
      ) : null}
    </Screen>
  );
}
