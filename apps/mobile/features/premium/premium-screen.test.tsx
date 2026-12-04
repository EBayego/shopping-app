import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PremiumScreen from "../../app/premium";
import { AppButton } from "../../components/app-button";
import type { PremiumStatus } from "./types";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { state, refresh, purchase, restore, manage, reconcile, offering, push } =
  vi.hoisted(() => {
    const status: PremiumStatus = {
      actorId: "user",
      enforcementEnabled: false,
      policyVersion: 1,
      active: false,
      accountLinked: true,
      canUseAi: true,
      canUseTemplates: true,
      aiMonthlyLimit: null,
      aiRemaining: null,
      periodEnd: null,
      hasSubscription: false,
      verificationRequired: false,
    };
    return {
      state: { status },
      refresh: vi.fn(),
      purchase: vi.fn(),
      restore: vi.fn(),
      manage: vi.fn(),
      reconcile: vi.fn(),
      offering: vi.fn(),
      push: vi.fn(),
    };
  });
vi.mock("react-native", () => ({
  Text: "Text",
  View: "View",
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator",
  StyleSheet: { create: <T,>(styles: T) => styles },
}));
vi.mock("expo-router", () => ({ router: { push } }));
vi.mock("../../components/screen", () => ({
  Screen: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("../auth/session-provider", () => ({
  useSession: () => ({ status: "ready", session: { user: { id: "user" } } }),
}));
vi.mock("./premium-context", () => ({
  usePremium: () => ({
    status: state.status,
    error: null,
    isLoading: false,
    refresh,
    billingBusy: false,
    setBillingBusy: () => undefined,
  }),
}));
vi.mock("../../services/purchases", () => ({
  getMonthlyOffering: offering,
  purchaseMonthly: purchase,
  restorePurchases: restore,
  managePurchases: manage,
}));
vi.mock("../../repositories/premium-repository", () => ({
  reconcilePremiumPurchase: reconcile,
}));
let renderer: ReactTestRenderer;
const monthly = { product: { priceString: "0,99 €" } };
const buttons = () => renderer.root.findAllByType(AppButton);
const button = (label: string) => {
  const found = buttons().find((node) => node.props.children === label);
  if (!found) throw new Error(`Missing ${label}`);
  return found;
};
async function render() {
  await act(async () => {
    renderer = create(<PremiumScreen />);
    await Promise.resolve();
  });
}
async function press(label: string) {
  await act(async () => {
    await (button(label).props.onPress as () => Promise<void>)();
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state.status, {
    enforcementEnabled: false,
    active: false,
    accountLinked: true,
    canUseAi: true,
    canUseTemplates: true,
    aiMonthlyLimit: null,
    aiRemaining: null,
    periodEnd: null,
    hasSubscription: false,
    verificationRequired: false,
  });
  refresh.mockImplementation(() => Promise.resolve({ ...state.status }));
  offering.mockResolvedValue(monthly);
  purchase.mockResolvedValue(undefined);
  restore.mockResolvedValue(undefined);
  manage.mockResolvedValue(undefined);
  reconcile.mockResolvedValue(undefined);
});
afterEach(async () => {
  if (renderer) await act(() => renderer.unmount());
});
describe("premium purchase experience", () => {
  it("keeps free mode usable without loading the billing provider", async () => {
    reconcile.mockRejectedValue(new Error("billing unavailable"));
    await render();
    expect(offering).not.toHaveBeenCalled();
    expect(JSON.stringify(renderer.toJSON())).toContain("disponibles gratis");
    await press("Actualizar estado");
    expect(reconcile).not.toHaveBeenCalled();
    expect(purchase).not.toHaveBeenCalled();
  });
  it("requires linking the anonymous identity before offering a purchase", async () => {
    Object.assign(state.status, {
      enforcementEnabled: true,
      accountLinked: false,
      aiMonthlyLimit: 50,
    });
    await render();
    await press("Vincular mi cuenta");
    expect(push).toHaveBeenCalledWith("/settings");
    expect(offering).not.toHaveBeenCalled();
  });
  it("uses the store price and rechecks free mode before opening checkout", async () => {
    Object.assign(state.status, {
      enforcementEnabled: true,
      aiMonthlyLimit: 50,
    });
    await render();
    expect(JSON.stringify(renderer.toJSON())).toContain("0,99 €");
    refresh.mockResolvedValueOnce({
      ...state.status,
      enforcementEnabled: false,
    });
    const checkout = buttons().find(
      (node) =>
        Array.isArray(node.props.children) &&
        node.props.children[0] === "Suscribirme por ",
    );
    expect(checkout).toBeDefined();
    await act(async () => {
      await (checkout!.props.onPress as () => Promise<void>)();
    });
    expect(purchase).not.toHaveBeenCalled();
    expect(reconcile).not.toHaveBeenCalled();
  });
  it("prevents another purchase while the first awaits server verification", async () => {
    Object.assign(state.status, {
      enforcementEnabled: true,
      aiMonthlyLimit: 50,
    });
    reconcile.mockRejectedValueOnce(new Error("Verificación pendiente"));
    await render();
    const checkout = buttons().find(
      (node) =>
        Array.isArray(node.props.children) &&
        node.props.children[0] === "Suscribirme por ",
    )!;
    await act(async () => {
      await (checkout.props.onPress as () => Promise<void>)();
    });
    expect(purchase).toHaveBeenCalledOnce();
    expect(reconcile).toHaveBeenCalledOnce();
    const updated = buttons().find(
      (node) =>
        Array.isArray(node.props.children) &&
        node.props.children[0] === "Suscribirme por ",
    )!;
    expect(updated.props.disabled).toBe(true);
  });
  it("shows the server quota for subscribers", async () => {
    Object.assign(state.status, {
      enforcementEnabled: true,
      active: true,
      hasSubscription: true,
      aiMonthlyLimit: 50,
      aiRemaining: 12,
    });
    await render();
    expect(offering).not.toHaveBeenCalled();
    expect(JSON.stringify(renderer.toJSON())).toContain(
      "interpretaciones disponibles",
    );
    await press("Gestionar suscripción en la tienda");
    expect(manage).toHaveBeenCalledWith("user");
  });
  it("keeps management accessible after a global switch to free", async () => {
    state.status.hasSubscription = true;
    await render();
    await press("Gestionar suscripción en la tienda");
    expect(manage).toHaveBeenCalledWith("user");
    expect(offering).not.toHaveBeenCalled();
  });
});
