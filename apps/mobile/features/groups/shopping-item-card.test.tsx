import React from "react";
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from "react-test-renderer";
import { expect, it, vi } from "vitest";
import { ShoppingItemCard } from "./shopping-item-card";
import type { ShoppingIntent } from "./types";
import * as productIcons from "./product-icons";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  StyleSheet: { create: <T,>(styles: T) => styles },
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons/Ionicons", () => ({ default: "Ionicons" }));

it("opens the link picker from the compact product details and keeps quantity controls independent", async () => {
  const onLink = vi.fn();
  const onDelete = vi.fn();
  const onQuantity = vi.fn();
  const intent: ShoppingIntent = {
    id: "intent",
    shopping_list_id: "list",
    raw_text: "pasta",
    normalized_name: "pasta",
    requested_quantity: 2,
    requested_unit: "kg",
    package_count: null,
    package_size: null,
    package_unit: null,
    package_type: null,
    total_amount: null,
    brand_preference: null,
    variant: null,
    product_concept_id: null,
    concept_resolution_method: null,
    concept_resolution_score: null,
    checked: false,
    created_by: null,
    created_at: "now",
    updated_at: "now",
    product_link: {
      offerId: "offer",
      productId: "product",
      marketId: "market",
      productName: "Pasta fideo cabellín",
      retailerId: "retailer",
      retailerCode: "ALCAMPO",
      retailerName: "Alcampo",
      price: 0.81,
      packageSize: 500,
      packageUnit: "g",
      source: "automatic",
      approximate: true,
      observedAt: new Date(Date.now() - 8 * 60 * 60 * 1_000).toISOString(),
      referenceAmount: 2,
      referenceUnit: "kg",
    },
  };
  let renderer!: ReactTestRenderer;
  const icon = vi.spyOn(productIcons, "productIcon");
  const props = { intent, onLink, onQuantity, onDelete, onEdit: vi.fn() };
  await act(() => {
    renderer = create(<ShoppingItemCard {...props} />);
  });

  icon.mockClear();
  await act(() => renderer.update(<ShoppingItemCard {...props} />));
  expect(icon).not.toHaveBeenCalled();

  const details = renderer.root.findByProps({
    accessibilityHint: "Abre Enlazar producto",
  });
  const contents = textOf(details).replace(/\s+/g, " ");
  expect(contents).toContain("Pasta");
  expect(contents).toMatch(/2 kg/i);
  expect(contents).toContain("Pasta fideo cabellín");
  expect(contents).toContain("Alcampo · 0,81 €");
  expect(contents).toContain("500 g");
  expect(contents).toContain("Precio orientativo");
  expect(contents).not.toMatch(
    /Comparado para|Enlace automático|Actualizado hace|Dato algo antiguo|Precio desactualizado|Precio muy antiguo/,
  );

  await act(() => press(details));
  await act(() =>
    press(
      renderer.root.findByProps({
        accessibilityLabel: "Aumentar cantidad de Pasta",
      }),
    ),
  );
  expect(onLink).toHaveBeenCalledOnce();
  expect(onQuantity).toHaveBeenCalledWith("increment");
  const remove = renderer.root.findByProps({
    accessibilityLabel: "Eliminar Pasta",
  });
  const linkButton = renderer.root.findByProps({
    accessibilityLabel: "Enlazar Pasta",
  });
  expect(remove.parent).not.toBe(linkButton.parent);
  expect(remove.parent?.children[0]).toMatchObject({ type: "Text" });
  await act(() => press(remove));
  expect(onDelete).toHaveBeenCalledOnce();
  await act(() => press(linkButton));
  expect(onLink).toHaveBeenCalledTimes(2);
  await act(() => renderer.unmount());
  icon.mockRestore();
});

function textOf(node: ReactTestInstance): string {
  return node.children
    .map((child) => (typeof child === "string" ? child : textOf(child)))
    .join(" ");
}

function press(node: ReactTestInstance): void {
  const handler: unknown = node.props.onPress;
  if (typeof handler !== "function") throw new TypeError("Missing onPress");
  (handler as () => void)();
}
