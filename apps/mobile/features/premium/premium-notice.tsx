import { router } from "expo-router";
import { Text, View } from "react-native";
import { AppButton } from "../../components/app-button";
import { useTheme } from "../theme/theme-context";
import { usePremium } from "./premium-context";

export function PremiumAccessNotice({
  feature,
}: {
  feature: "voice_ai" | "shopping_templates";
}) {
  const { status, error } = usePremium();
  const { colors } = useTheme();
  if (error)
    return (
      <Text style={{ color: colors.muted }}>
        No se pudo actualizar el acceso a Premium. Puedes reintentarlo desde
        Ajustes.
      </Text>
    );
  if (
    !status?.enforcementEnabled ||
    (feature === "voice_ai" ? status.canUseAi : status.canUseTemplates)
  )
    return null;
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.text }}>
        {status.verificationRequired
          ? "Actualiza el estado de tu suscripción."
          : feature === "voice_ai"
            ? "La interpretación con IA está incluida en Premium. El dictado local sigue disponible."
            : "Guardar y añadir plantillas está incluido en Premium. Puedes seguir consultando y gestionando las que ya tienes."}
      </Text>
      <AppButton tone="secondary" onPress={() => router.push("/premium")}>
        {status.verificationRequired ? "Actualizar suscripción" : "Ver Premium"}
      </AppButton>
    </View>
  );
}
export function PremiumSettingsEntry() {
  const { status, error } = usePremium();
  if (!status?.enforcementEnabled && !status?.hasSubscription && !error)
    return null;
  return (
    <AppButton tone="secondary" onPress={() => router.push("/premium")}>
      {error ? "Comprobar acceso a Premium" : "Premium y suscripción"}
    </AppButton>
  );
}
