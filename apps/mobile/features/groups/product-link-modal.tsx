import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Screen } from "../../components/screen";
import { ProductSearchPanel } from "../search/product-search-panel";
import type { ProductSearchOffer, ProductSearchResult } from "../search/types";
import { useThemedStyles } from "../theme/theme-context";
import { useOfflineSync } from "../../offline/offline-sync-provider";
import { useLinkProductMutation } from "./queries";
import { productLinkInput, readProductLink } from "./product-links";
import type { ShoppingIntent } from "./types";
import { createOperationId } from "../../lib/operation-id";
import { getErrorMessage } from "../../lib/errors";
import { spacing, type ThemeColors } from "../../lib/theme";

export function ProductLinkModal({
  intent,
  groupId,
  onClose,
}: {
  intent: ShoppingIntent;
  groupId: string;
  onClose: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const sync = useOfflineSync();
  const link = useLinkProductMutation(groupId);
  const selected = readProductLink(intent.product_link);
  const removeLink = () =>
    link.mutate(
      {
        intentId: intent.id,
        operationId: createOperationId(),
        expectedInput: productLinkInput(intent),
        productId: null,
        marketId: null,
        snapshot: null,
      },
      { onSuccess: onClose },
    );
  const choose = (result: ProductSearchResult, offer: ProductSearchOffer) => {
    const product = result.retailerProducts.find(
      (item) => item.id === offer.retailerProduct.id,
    );
    link.mutate(
      {
        intentId: intent.id,
        operationId: createOperationId(),
        expectedInput: productLinkInput(intent),
        productId: offer.retailerProduct.id,
        marketId: offer.market.id,
        snapshot: {
          offerId: "pending",
          productId: offer.retailerProduct.id,
          marketId: offer.market.id,
          productName: offer.retailerProduct.name,
          retailerId: offer.retailer.id,
          retailerCode: offer.retailer.code,
          retailerName: offer.retailer.name,
          imageUrl: offer.retailerProduct.imageUrl,
          packageSize: product?.packageSize ?? null,
          packageUnit: product?.packageUnit ?? null,
          packageCount: product?.packageCount ?? null,
          price:
            offer.requiresMembership ||
            ["multi_buy", "membership", "other"].includes(
              offer.promotion?.type ?? "",
            )
              ? offer.normalPrice
              : offer.price,
          observedAt: offer.observedAt,
          source: "manual",
          approximate: false,
        },
      },
      { onSuccess: onClose },
    );
  };
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaProvider>
        <Screen safeAreaEdges={["top", "bottom", "left", "right"]}>
          <View style={styles.heading}>
            <Text accessibilityRole="header" style={styles.title}>
              Enlazar producto
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              style={styles.close}
            >
              <Text style={styles.closeText}>Cerrar</Text>
            </Pressable>
          </View>
          <Text style={styles.intent}>{intent.raw_text}</Text>
          {!sync.isOnline ? (
            <Text style={styles.hint}>
              Sin conexión. Puedes quitar el enlace o elegir entre resultados
              guardados; se validarán al sincronizar.
            </Text>
          ) : null}
          {link.error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {getErrorMessage(link.error)}
            </Text>
          ) : null}
          <ProductSearchPanel
            mode="link"
            initialQuery={[
              intent.normalized_name,
              intent.variant,
              intent.brand_preference,
            ]
              .filter(Boolean)
              .join(" ")}
            selectedLink={selected ?? undefined}
            onRemoveLink={removeLink}
            adding={link.isPending}
            shoppingListId={intent.shopping_list_id}
            onAddFreeItem={() => undefined}
            onSelectProduct={() => undefined}
            onSelectOffer={choose}
          />
        </Screen>
      </SafeAreaProvider>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    heading: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
    title: { flex: 1, color: colors.text, fontSize: 23, fontWeight: "700" },
    close: {
      minHeight: 44,
      justifyContent: "center",
      paddingHorizontal: spacing.sm,
    },
    closeText: { color: colors.primary, fontWeight: "700" },
    intent: { color: colors.text, fontSize: 17, fontWeight: "600" },
    hint: { color: colors.muted, lineHeight: 21 },
    error: { color: colors.danger },
  });
