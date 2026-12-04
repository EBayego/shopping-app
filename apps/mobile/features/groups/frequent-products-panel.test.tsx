import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { FrequentProductsPanel } from "./frequent-products-panel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  StyleSheet: { create: <T,>(styles: T) => styles },
}));
vi.mock("@expo/vector-icons/Ionicons", () => ({ default: "Ionicons" }));

const product = {
  normalizedName: "judías",
  variant: "verdes",
  brandPreference: null,
};

describe("frequent products panel", () => {
  it("shows a non-interactive placeholder without explanatory text when empty", async () => {
    const onAdd = vi.fn(() => Promise.resolve());
    let renderer!: ReactTestRenderer;
    await act(() => {
      renderer = create(
        <FrequentProductsPanel
          products={[]}
          columns={3}
          adding={false}
          onAdd={onAdd}
        />,
      );
    });
    const json = JSON.stringify(renderer.toJSON());
    expect(json).toContain("Sin productos...");
    expect(json).not.toContain("Aquí aparecerán");
    expect(json).not.toContain("90 días");
    expect(
      renderer.root.findAllByProps({ accessibilityRole: "button" }),
    ).toHaveLength(0);
    expect(onAdd).not.toHaveBeenCalled();
    await act(() => renderer.unmount());
  });
  it("shows product cards without quantities and adds the selected product", async () => {
    const onAdd = vi.fn(() => Promise.resolve());
    let renderer!: ReactTestRenderer;
    await act(() => {
      renderer = create(
        <FrequentProductsPanel
          products={[product]}
          columns={3}
          adding={false}
          onAdd={onAdd}
        />,
      );
    });
    const json = JSON.stringify(renderer.toJSON());
    expect(json).toContain("🥬");
    expect(json).toContain("Judías verdes");
    expect(json).not.toContain("cantidad");
    expect(json).not.toContain("Los que más añades");
    expect(json).not.toContain("Sin productos...");
    const card = renderer.root.findByProps({
      accessibilityLabel: "Añadir Judías verdes",
    });
    await act(async () => {
      (card.props.onPress as () => void)();
      await Promise.resolve();
    });
    expect(onAdd).toHaveBeenCalledExactlyOnceWith(product);
    await act(() => renderer.unmount());
  });
  it("blocks double taps and shows failures next to the products", async () => {
    let reject!: (error: Error) => void;
    const onAdd = vi.fn(
      () =>
        new Promise<void>((_, rejectPromise) => {
          reject = rejectPromise;
        }),
    );
    let renderer!: ReactTestRenderer;
    await act(() => {
      renderer = create(
        <FrequentProductsPanel
          products={[product]}
          columns={1}
          adding={false}
          onAdd={onAdd}
        />,
      );
    });
    const card = renderer.root.findByProps({
      accessibilityLabel: "Añadir Judías verdes",
    });
    await act(() => {
      (card.props.onPress as () => void)();
      (card.props.onPress as () => void)();
    });
    expect(onAdd).toHaveBeenCalledOnce();
    expect(card.props.disabled).toBe(true);
    await act(async () => {
      reject(new Error("No se pudo guardar"));
      await Promise.resolve();
    });
    expect(JSON.stringify(renderer.toJSON())).toContain("No se pudo guardar");
    expect(card.props.disabled).toBe(false);
    await act(() => renderer.unmount());
  });
});
