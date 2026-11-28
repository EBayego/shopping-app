import { useEffect, useState } from "react";
import { matchesProductLink } from "@shopping-app/domain";
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { AppButton } from "../../components/app-button";
import { AppInput } from "../../components/app-input";
import type { ProductLink } from "../groups/product-links";
import { useThemedStyles, useTheme } from "../theme/theme-context";
import { getErrorMessage } from "../../lib/errors";
import { spacing, type ThemeColors } from "../../lib/theme";
import {
  formatObservedAge,
  formatPrice,
  formatPricePerUnit,
  formatProductPackage,
  freshnessLabel,
  resultBrand,
  resultFormat,
  resultName,
} from "./formatting";
import { useProductSearchQuery } from "./queries";
import type { ProductSearchOffer, ProductSearchResult } from "./types";

interface ProductSearchPanelProps {
  mode?: "add" | "link";
  initialQuery?: string;
  selectedLink?: ProductLink | undefined;
  onRemoveLink?: (() => void) | undefined;
  onSelectOffer?:
    | ((result: ProductSearchResult, offer: ProductSearchOffer) => void)
    | undefined;
  shoppingListId: string;
  adding: boolean;
  onAddFreeItem: (text: string) => void;
  onClose?: (() => void) | undefined;
  onVoicePress?: (() => void) | undefined;
  onRefreshOffers?: (result: ProductSearchResult) => void;
  onSelectProduct: (result: ProductSearchResult) => void;
}

export function ProductSearchPanel({
  mode = "add",
  initialQuery = "",
  selectedLink,
  onRemoveLink,
  onSelectOffer,
  shoppingListId,
  adding,
  onAddFreeItem,
  onClose,
  onVoicePress,
  onRefreshOffers,
  onSelectProduct,
}: ProductSearchPanelProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [query, setQuery] = useState(initialQuery);
  const debouncedQuery = useDebouncedValue(query.trim(), 350);
  const search = useProductSearchQuery(shoppingListId, debouncedQuery);
  const results =
    mode === "link" && search.data
      ? linkResults(search.data, debouncedQuery, selectedLink)
      : search.data;
  const selectedFormat = formatProductPackage(selectedLink);

  return (
    <View style={styles.panel}>
      {onClose ? (
        <View style={styles.panelHeading}>
          <Text style={styles.title}>
            {mode === "link" ? "Enlazar producto" : "Añadir producto"}
          </Text>
          <Pressable accessibilityRole="button" onPress={onClose}>
            <Text style={styles.action}>Cerrar</Text>
          </Pressable>
        </View>
      ) : null}
      <AppInput
        label="Buscar producto"
        onChangeText={setQuery}
        placeholder="Leche semidesnatada"
        rightAccessory={
          onVoicePress ? (
            <Pressable
              accessibilityLabel="Añadir productos por voz"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onVoicePress}
              style={styles.microphoneButton}
            >
              <Text style={styles.microphone}>🎙️</Text>
            </Pressable>
          ) : null
        }
        value={query}
      />

      {mode === "link" && selectedLink ? (
        <View style={[styles.card, styles.selectedCard]}>
          <Text
            accessibilityState={{ selected: true }}
            style={styles.selectedLabel}
          >
            ✓ Seleccionado
          </Text>
          <View style={styles.productHeader}>
            {selectedLink.imageUrl ? (
              <Image
                source={{ uri: selectedLink.imageUrl }}
                style={styles.image}
              />
            ) : null}
            <View style={styles.productCopy}>
              <Text style={styles.productName}>{selectedLink.productName}</Text>
              <Text style={styles.meta}>
                {selectedLink.retailerName} · {formatPrice(selectedLink.price)}
              </Text>
              {selectedFormat ? (
                <Text style={styles.meta}>{selectedFormat}</Text>
              ) : null}
            </View>
          </View>
          {onRemoveLink ? (
            <AppButton
              disabled={adding}
              onPress={onRemoveLink}
              tone="secondary"
            >
              Quitar enlace
            </AppButton>
          ) : null}
        </View>
      ) : null}

      {mode === "add" && query.trim().length > 0 ? (
        <AppButton
          disabled={adding}
          tone="secondary"
          onPress={() => {
            onAddFreeItem(query.trim());
            setQuery("");
          }}
        >
          Añadir “{query.trim()}” como item libre
        </AppButton>
      ) : null}

      {debouncedQuery.length < 2 ? (
        <Text style={styles.hint}>Escribe al menos dos caracteres.</Text>
      ) : search.isFetching ? (
        <View style={styles.statusRow}>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.hint}>Buscando en el catálogo…</Text>
        </View>
      ) : search.isError ? (
        <View style={styles.stateBox}>
          <Text style={styles.error}>No se pudo completar la búsqueda.</Text>
          <Text style={styles.hint}>{getErrorMessage(search.error)}</Text>
          <AppButton tone="secondary" onPress={() => void search.refetch()}>
            Reintentar búsqueda
          </AppButton>
        </View>
      ) : results?.length === 0 ? (
        <View style={styles.stateBox}>
          <Text style={styles.title}>Sin resultados de catálogo</Text>
          <Text style={styles.hint}>
            {mode === "link"
              ? selectedLink
                ? "Prueba otro nombre para buscar alternativas."
                : "Prueba otro nombre o conserva el artículo sin enlazar."
              : "Puedes añadir el texto como item libre y completarlo después."}
          </Text>
        </View>
      ) : (
        <View style={styles.results}>
          {results?.map((result, index) => (
            <ProductResultCard
              key={
                result.concept?.id ?? result.retailerProducts[0]?.id ?? index
              }
              adding={adding}
              mode={mode}
              onSelectOffer={onSelectOffer}
              onRefreshOffers={onRefreshOffers}
              onSelect={(selected) => {
                onSelectProduct(selected);
                setQuery("");
              }}
              result={result}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function linkResults(
  results: readonly ProductSearchResult[],
  query: string,
  selectedLink: ProductLink | undefined,
): ProductSearchResult[] {
  return results.flatMap((result) => {
    const offers = result.offers.filter(
      (offer) =>
        !(
          selectedLink &&
          offer.retailerProduct.id === selectedLink.productId &&
          offer.market.id === selectedLink.marketId
        ) && matchesProductLink(query, offer.retailerProduct),
    );
    if (offers.length === 0) return [];
    const productIds = new Set(offers.map((offer) => offer.retailerProduct.id));
    return [
      {
        ...result,
        offers,
        retailerProducts: result.retailerProducts.filter(({ id }) =>
          productIds.has(id),
        ),
      },
    ];
  });
}

function ProductResultCard({
  mode,
  onSelectOffer,
  result,
  adding,
  onRefreshOffers,
  onSelect,
}: {
  mode: "add" | "link";
  onSelectOffer?:
    | ((result: ProductSearchResult, offer: ProductSearchOffer) => void)
    | undefined;
  result: ProductSearchResult;
  adding: boolean;
  onRefreshOffers?: ((result: ProductSearchResult) => void) | undefined;
  onSelect: (result: ProductSearchResult) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const featured =
    result.retailerProducts.find((product) => product.imageUrl) ??
    result.retailerProducts[0];
  const imageUrl = featured?.imageUrl;
  const brand = mode === "link" ? featured?.brand : resultBrand(result);
  const format =
    mode === "link" ? formatProductPackage(featured) : resultFormat(result);
  const hasOldOffer = result.offers.some(
    (offer) => offer.freshness !== "FRESH",
  );

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityLabel={
          mode === "link" ? resultName(result) : `Añadir ${resultName(result)}`
        }
        accessibilityRole="button"
        disabled={adding || mode === "link"}
        onPress={() => onSelect(result)}
        style={styles.productHeader}
      >
        {imageUrl ? (
          <Image source={{ uri: imageUrl }} style={styles.image} />
        ) : (
          <View style={[styles.image, styles.imagePlaceholder]}>
            <Text style={styles.imagePlaceholderText}>Sin imagen</Text>
          </View>
        )}
        <View style={styles.productCopy}>
          <Text style={styles.productName}>{resultName(result)}</Text>
          {brand ? <Text style={styles.meta}>{brand}</Text> : null}
          {format ? <Text style={styles.meta}>{format}</Text> : null}
          {mode === "add" ? (
            <Text style={styles.selectText}>Seleccionar producto</Text>
          ) : null}
        </View>
      </Pressable>

      {result.offers.length === 0 ? (
        <Text style={styles.hint}>
          Sin ofertas disponibles para este código postal.
        </Text>
      ) : (
        <View style={styles.offers}>
          {result.offers.map((offer) => (
            <View key={`${offer.market.id}:${offer.retailerProduct.id}`}>
              {mode === "link" ? (
                <>
                  <Text style={styles.productName}>
                    {offer.retailerProduct.name}
                  </Text>
                  <Text style={styles.meta}>
                    {resultFormat({
                      ...result,
                      retailerProducts: result.retailerProducts.filter(
                        (product) => product.id === offer.retailerProduct.id,
                      ),
                    })}
                  </Text>
                </>
              ) : null}
              <OfferRow offer={offer} />
              {mode === "link" ? (
                <AppButton
                  disabled={adding || !offer.availability}
                  accessibilityLabel={`Enlazar ${offer.retailerProduct.name} de ${offer.retailer.name}`}
                  onPress={() => onSelectOffer?.(result, offer)}
                  tone="secondary"
                >
                  Enlazar este producto
                </AppButton>
              ) : null}
            </View>
          ))}
        </View>
      )}

      {hasOldOffer && onRefreshOffers ? (
        <Pressable onPress={() => onRefreshOffers(result)}>
          <Text style={styles.action}>Solicitar actualización</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function OfferRow({ offer }: { offer: ProductSearchOffer }) {
  const styles = useThemedStyles(createStyles);
  const unitPrice = formatPricePerUnit(offer.pricePerUnit, offer.referenceUnit);
  const stale = freshnessLabel(offer.freshness);
  return (
    <View style={styles.offer}>
      <View style={styles.offerHeading}>
        <Text style={styles.retailer}>{offer.retailer.name}</Text>
        <Text style={styles.price}>{formatPrice(offer.price)}</Text>
      </View>
      {unitPrice ? <Text style={styles.unitPrice}>{unitPrice}</Text> : null}
      {offer.promotion ? (
        <Text style={styles.promotion}>
          {offer.promotion.text ?? "Promoción disponible"}
          {offer.requiresMembership ? " · Requiere membresía" : ""}
        </Text>
      ) : offer.requiresMembership ? (
        <Text style={styles.promotion}>Requiere membresía</Text>
      ) : null}
      <Text style={offer.availability ? styles.available : styles.unavailable}>
        {offer.availability ? "Disponible" : "No disponible"}
      </Text>
      <View style={styles.freshnessRow}>
        <Text style={styles.age}>{formatObservedAge(offer.observedAt)}</Text>
        {stale ? <Text style={styles.stale}>{stale}</Text> : null}
      </View>
    </View>
  );
}

function useDebouncedValue(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [delayMs, value]);
  return debounced;
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    panel: { gap: spacing.md, marginVertical: spacing.sm },
    panelHeading: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    title: { color: colors.text, fontSize: 18, fontWeight: "700" },
    action: { color: colors.primary, fontWeight: "700" },
    microphoneButton: {
      width: 40,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 20,
    },
    microphone: { fontSize: 22 },
    hint: { color: colors.muted, lineHeight: 20 },
    error: { color: colors.danger, fontWeight: "700" },
    statusRow: { flexDirection: "row", gap: spacing.sm, alignItems: "center" },
    stateBox: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 12,
      padding: spacing.md,
      gap: spacing.sm,
    },
    results: { gap: spacing.md },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 14,
      padding: spacing.md,
      gap: spacing.md,
    },
    selectedCard: {
      backgroundColor: colors.successBackground,
      borderColor: colors.primary,
      borderWidth: 2,
    },
    selectedLabel: {
      color: colors.primary,
      fontWeight: "700",
      alignSelf: "flex-end",
    },
    productHeader: { flexDirection: "row", gap: spacing.md },
    productCopy: { flex: 1, gap: spacing.xs },
    productName: { color: colors.text, fontSize: 17, fontWeight: "700" },
    meta: { color: colors.muted },
    selectText: {
      color: colors.primary,
      fontWeight: "700",
      marginTop: spacing.xs,
    },
    image: { width: 72, height: 72, borderRadius: 10 },
    imagePlaceholder: {
      backgroundColor: colors.background,
      alignItems: "center",
      justifyContent: "center",
    },
    imagePlaceholderText: { color: colors.muted, fontSize: 11 },
    offers: { gap: spacing.sm },
    offer: {
      borderTopColor: colors.border,
      borderTopWidth: 1,
      paddingTop: spacing.sm,
      gap: spacing.xs,
    },
    offerHeading: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "baseline",
    },
    retailer: { color: colors.text, fontWeight: "700" },
    price: { color: colors.text, fontSize: 18, fontWeight: "800" },
    unitPrice: { color: colors.text, fontWeight: "600" },
    promotion: { color: colors.primary, fontWeight: "600" },
    available: { color: colors.primary },
    unavailable: { color: colors.danger },
    freshnessRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
    age: { color: colors.muted, fontSize: 12 },
    stale: { color: colors.muted, fontSize: 12, fontWeight: "600" },
  });
