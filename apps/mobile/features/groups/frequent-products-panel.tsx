import Ionicons from "@expo/vector-icons/Ionicons";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { getErrorMessage } from "../../lib/errors";
import { spacing, type ThemeColors } from "../../lib/theme";
import { useThemedStyles, useTheme } from "../theme/theme-context";
import {
  frequentProductKey,
  frequentProductName,
  type FrequentProduct,
} from "./frequent-products";
import { productIcon } from "./product-icons";

export function FrequentProductsPanel({
  products,
  columns,
  adding,
  onAdd,
}: {
  products: readonly FrequentProduct[];
  columns: number;
  adding: boolean;
  onAdd: (product: FrequentProduct) => Promise<void>;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const disabled = adding || pending;
  const add = async (product: FrequentProduct) => {
    if (adding || submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError(null);
    try {
      await onAdd(product);
    } catch (cause) {
      setError(getErrorMessage(cause));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  };
  const rows: FrequentProduct[][] = [];
  for (let index = 0; index < products.length; index += columns) {
    rows.push(products.slice(index, index + columns));
  }
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        Productos frecuentes
      </Text>
      {products.length === 0 ? (
        <View style={styles.row}>
          <View
            accessible
            accessibilityLabel="Sin productos..."
            style={[styles.card, styles.placeholderCard]}
          >
            <Ionicons name="basket-outline" size={26} color={colors.muted} />
            <Text style={[styles.title, styles.placeholderTitle]}>
              Sin productos...
            </Text>
            <View style={styles.placeholderAction} />
          </View>
          {Array.from({ length: columns - 1 }, (_, index) => (
            <View key={index} style={styles.cell} />
          ))}
        </View>
      ) : null}
      {rows.map((row) => (
        <View key={frequentProductKey(row[0]!)} style={styles.row}>
          {row.map((product) => {
            const name = frequentProductName(product);
            return (
              <Pressable
                key={frequentProductKey(product)}
                accessibilityRole="button"
                accessibilityLabel={`Añadir ${name}`}
                accessibilityState={{ disabled }}
                disabled={disabled}
                onPress={() => void add(product)}
                style={({ pressed }) => [
                  styles.card,
                  (pressed || disabled) && styles.dimmed,
                ]}
              >
                <Text accessible={false} style={styles.illustration}>
                  {productIcon(
                    `${product.normalizedName} ${product.variant ?? ""}`,
                  )}
                </Text>
                <Text style={styles.title}>{name}</Text>
                <Ionicons
                  name="add-circle-outline"
                  size={24}
                  color={colors.primary}
                />
              </Pressable>
            );
          })}
          {Array.from({ length: columns - row.length }, (_, index) => (
            <View key={index} style={styles.cell} />
          ))}
        </View>
      ))}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    section: { gap: spacing.sm, marginTop: spacing.md },
    heading: { color: colors.text, fontSize: 18, fontWeight: "700" },
    row: { flexDirection: "row", alignItems: "stretch", gap: spacing.sm },
    cell: { flex: 1, minWidth: 0 },
    card: {
      flex: 1,
      minWidth: 0,
      minHeight: 112,
      padding: spacing.sm,
      gap: spacing.sm,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      alignItems: "center",
      justifyContent: "space-between",
    },
    illustration: { fontSize: 26 },
    placeholderCard: { backgroundColor: colors.border, opacity: 0.65 },
    placeholderTitle: { color: colors.muted },
    placeholderAction: { height: 24 },
    title: {
      color: colors.text,
      fontSize: 14,
      fontWeight: "700",
      textAlign: "center",
      lineHeight: 18,
    },
    dimmed: { opacity: 0.5 },
    error: { color: colors.danger, lineHeight: 20 },
  });
