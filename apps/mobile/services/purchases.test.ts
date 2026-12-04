import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getMonthlyOffering,
  managePurchases,
  purchaseMonthly,
  restorePurchases,
} from "./purchases";
import type { PurchasesPackage } from "react-native-purchases";

const { state, sdk, getPremiumStatus } = vi.hoisted(() => ({
  state: {
    identity: "user",
    anonymous: false,
    configured: false,
    sdkIdentity: "user",
  },
  sdk: {
    isConfigured: vi.fn(),
    configure: vi.fn(),
    logIn: vi.fn(),
    getAppUserID: vi.fn(),
    getOfferings: vi.fn(),
    purchasePackage: vi.fn(),
    restorePurchases: vi.fn(),
    showManageSubscriptions: vi.fn(),
    getCustomerInfo: vi.fn(),
    PURCHASES_ERROR_CODE: { PAYMENT_PENDING_ERROR: "pending" },
  },
  getPremiumStatus: vi.fn(),
}));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("react-native-purchases", () => ({ default: sdk }));
vi.mock("../repositories/premium-repository", () => ({ getPremiumStatus }));
vi.mock("./supabase", () => ({
  getSupabaseClient: () => ({
    auth: {
      getSession: () =>
        Promise.resolve({
          error: null,
          data: {
            session: {
              user: { id: state.identity, is_anonymous: state.anonymous },
            },
          },
        }),
    },
  }),
}));
const offering = {
  product: { priceString: "0,99 €", subscriptionPeriod: "P1M" },
  identifier: "$rc_monthly",
} as PurchasesPackage;
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, {
    identity: "user",
    anonymous: false,
    configured: false,
    sdkIdentity: "user",
  });
  process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY = "public-key";
  sdk.isConfigured.mockImplementation(() => Promise.resolve(state.configured));
  sdk.getAppUserID.mockImplementation(() => Promise.resolve(state.sdkIdentity));
  sdk.getOfferings.mockResolvedValue({ current: { monthly: offering } });
  sdk.logIn.mockResolvedValue({});
  sdk.purchasePackage.mockResolvedValue({});
  sdk.restorePurchases.mockResolvedValue({});
  sdk.getCustomerInfo.mockResolvedValue({ entitlements: { active: {} } });
  getPremiumStatus.mockResolvedValue({
    enforcementEnabled: true,
    active: false,
    verificationRequired: false,
  });
});
describe("purchase adapter", () => {
  it("uses the stable linked identity and the localized monthly package", async () => {
    expect(await getMonthlyOffering("user")).toBe(offering);
    expect(sdk.configure).toHaveBeenCalledWith({
      apiKey: "public-key",
      appUserID: "user",
    });
    await purchaseMonthly("user", offering);
    expect(sdk.purchasePackage).toHaveBeenCalledWith(offering);
  });
  it("rechecks the global switch immediately before purchasing", async () => {
    getPremiumStatus.mockResolvedValue({ enforcementEnabled: false });
    await expect(purchaseMonthly("user", offering)).rejects.toThrow("gratis");
    expect(sdk.purchasePackage).not.toHaveBeenCalled();
  });
  it("never configures purchases for anonymous or changed identities", async () => {
    state.anonymous = true;
    await expect(getMonthlyOffering("user")).rejects.toThrow("Vincula");
    state.anonymous = false;
    state.identity = "other";
    await expect(purchaseMonthly("user", offering)).rejects.toThrow("Vincula");
    expect(sdk.configure).not.toHaveBeenCalled();
  });
  it("logs in the current account when the SDK remembers a previous account", async () => {
    state.configured = true;
    state.sdkIdentity = "previous";
    await restorePurchases("user");
    expect(sdk.logIn).toHaveBeenCalledWith("user");
    expect(sdk.restorePurchases).toHaveBeenCalled();
  });
  it("does not sell again while the server needs subscription verification", async () => {
    getPremiumStatus.mockResolvedValue({
      enforcementEnabled: true,
      verificationRequired: true,
    });
    await expect(purchaseMonthly("user", offering)).rejects.toThrow(
      "suscripción existente",
    );
    expect(sdk.purchasePackage).not.toHaveBeenCalled();
  });
  it("keeps subscription management available in free mode", async () => {
    getPremiumStatus.mockResolvedValue({ enforcementEnabled: false });
    await managePurchases("user");
    expect(sdk.showManageSubscriptions).toHaveBeenCalled();
  });
  it("does not charge again when the store already has an active entitlement", async () => {
    sdk.getCustomerInfo.mockResolvedValue({
      entitlements: { active: { premium: {} } },
    });
    await expect(purchaseMonthly("user", offering)).rejects.toThrow(
      "ya tiene una compra activa",
    );
    expect(sdk.purchasePackage).not.toHaveBeenCalled();
  });
  it("reports pending payments without granting access or retrying a purchase", async () => {
    sdk.purchasePackage.mockRejectedValue({ code: "pending" });
    await expect(purchaseMonthly("user", offering)).rejects.toMatchObject({
      code: "PURCHASE_PENDING",
    });
    expect(sdk.purchasePackage).toHaveBeenCalledOnce();
  });
});
