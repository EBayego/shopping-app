import { memo } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import type { ShoppingIntent } from "./types";
import { ShoppingItemCard } from "./shopping-item-card";

export const ShoppingIntentCell = memo(function ShoppingIntentCell({
  intent,
  retailerEnabled,
  style,
  onQuantity,
  onDelete,
  onLink,
  onEdit,
}: {
  intent: ShoppingIntent;
  retailerEnabled: boolean;
  style: StyleProp<ViewStyle>;
  onQuantity: (intentId: string, direction: "increment" | "decrement") => void;
  onDelete: (intentId: string) => void;
  onLink: (intentId: string) => void;
  onEdit: (intent: ShoppingIntent) => void;
}) {
  return (
    <View style={style}>
      <ShoppingItemCard
        intent={intent}
        retailerEnabled={retailerEnabled}
        onQuantity={(direction) => onQuantity(intent.id, direction)}
        onDelete={() => onDelete(intent.id)}
        onLink={() => onLink(intent.id)}
        onEdit={() => onEdit(intent)}
      />
    </View>
  );
});
