import { describe, expect, it, vi } from "vitest";
import {
  parseBillingEvent,
  parseBillingSnapshot,
} from "./_shared/billing-core.ts";
import {
  createBillingReconcileHandler,
  createBillingWebhookHandler,
  type BillingDependencies,
} from "./_shared/billing-handlers.ts";

const actor = "a1290000-0000-4000-8000-000000000001";
const now = Date.now();
function payload(overrides: Record<string, unknown> = {}) {
  return {
    request_date_ms: now,
    subscriber: {
      original_app_user_id: actor,
      entitlements: { premium: { product_identifier: "monthly" } },
      subscriptions: {
        monthly: {
          purchase_date: new Date(now - 3600000).toISOString(),
          expires_date: new Date(now + 86400000).toISOString(),
          is_sandbox: true,
          store: "app_store",
          ownership_type: "PURCHASED",
          refunded_at: null,
          ...overrides,
        },
      },
    },
  };
}
function deps(): BillingDependencies {
  const values: Record<string, string> = {
    BILLING_ENVIRONMENT: "sandbox",
    REVENUECAT_SECRET_API_KEY: "private",
    REVENUECAT_ENTITLEMENT_ID: "premium",
    REVENUECAT_PRODUCT_IDS: "monthly",
    REVENUECAT_WEBHOOK_AUTHORIZATION: "Bearer hook-secret",
  };
  return {
    env: (key) => values[key],
    fetch: vi.fn<typeof fetch>().mockResolvedValue(Response.json(payload())),
    authenticate: vi
      .fn()
      .mockResolvedValue({ service: false, actorId: actor, linked: true }),
    record: vi.fn().mockResolvedValue(undefined),
    enqueue: vi.fn().mockResolvedValue(undefined),
    claim: vi.fn().mockResolvedValue(true),
    targets: vi.fn().mockResolvedValue([actor]),
    cleanup: vi.fn().mockResolvedValue(undefined),
  };
}
const request = (body: unknown, token = "Bearer user") =>
  new Request("https://test", {
    method: "POST",
    headers: { authorization: token, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
describe("verified billing snapshots", () => {
  it("accepts monthly purchases and keeps cancelled renewals until expiry", () => {
    expect(
      parseBillingSnapshot(
        payload({ unsubscribe_detected_at: new Date(now).toISOString() }),
        actor,
        "sandbox",
        "premium",
        ["monthly"],
        now,
      ).active,
    ).toBe(true);
  });
  it.each([
    { is_sandbox: false },
    { refunded_at: new Date(now).toISOString() },
    { ownership_type: "FAMILY_SHARED" },
    { expires_date: new Date(now - 1).toISOString() },
    { expires_date: null },
    { store: "promotional" },
  ])("does not grant an ineligible subscription %j", (fields) => {
    expect(
      parseBillingSnapshot(
        payload(fields),
        actor,
        "sandbox",
        "premium",
        ["monthly"],
        now,
      ).active,
    ).toBe(false);
  });
  it("honors a verified grace period", () => {
    expect(
      parseBillingSnapshot(
        payload({
          expires_date: new Date(now - 1).toISOString(),
          grace_period_expires_date: new Date(now + 3600000).toISOString(),
        }),
        actor,
        "sandbox",
        "premium",
        ["monthly"],
        now,
      ).active,
    ).toBe(true);
  });
  it("does not grant aliases owned by another account or unknown products", () => {
    const value = payload();
    value.subscriber.original_app_user_id = "other-account";
    expect(
      parseBillingSnapshot(
        value,
        actor,
        "sandbox",
        "premium",
        ["monthly"],
        now,
      ),
    ).toMatchObject({ active: false, ownershipConflict: true });
    expect(
      parseBillingSnapshot(
        payload(),
        actor,
        "sandbox",
        "premium",
        ["other"],
        now,
      ).active,
    ).toBe(false);
  });
  it("rejects malformed snapshots rather than revoking or granting on an API error", () => {
    expect(() =>
      parseBillingSnapshot(
        { subscriber: {} },
        actor,
        "sandbox",
        "premium",
        ["monthly"],
        now,
      ),
    ).toThrow();
  });
  it("handles transfers and ignores test events and other environments", () => {
    expect(
      parseBillingEvent(
        {
          event: {
            id: "id",
            type: "TRANSFER",
            environment: "SANDBOX",
            transferred_from: [actor],
            transferred_to: [actor, "$RCAnonymousID:x"],
          },
        },
        "sandbox",
      )?.actors,
    ).toEqual([actor]);
    expect(
      parseBillingEvent(
        { event: { id: "id", type: "TEST", environment: "SANDBOX" } },
        "sandbox",
      ),
    ).toBeNull();
    expect(
      parseBillingEvent(
        { event: { id: "id", type: "RENEWAL", environment: "PRODUCTION" } },
        "sandbox",
      ),
    ).toBeNull();
  });
});
describe("billing handlers", () => {
  it("reconciles only the authenticated identity using the documented server endpoint", async () => {
    const dependencies = deps();
    const result = await createBillingReconcileHandler(dependencies)(
      request({}),
    );
    expect(result.status).toBe(200);
    expect(dependencies.fetch).toHaveBeenCalledWith(
      `https://api.revenuecat.com/v1/subscribers/${actor}`,
      expect.objectContaining({ headers: { Authorization: "Bearer private" } }),
    );
    expect(dependencies.record).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: actor, active: true }),
    );
  });
  it("rejects spoofed identities, anonymous purchases and user repair requests", async () => {
    const dependencies = deps();
    const handle = createBillingReconcileHandler(dependencies);
    expect((await handle(request({ actorId: "other" }))).status).toBe(400);
    expect((await handle(request({ repair: true }))).status).toBe(403);
    dependencies.authenticate = vi
      .fn()
      .mockResolvedValue({ service: false, actorId: actor, linked: false });
    expect((await handle(request({}))).status).toBe(403);
    expect(dependencies.fetch).not.toHaveBeenCalled();
  });
  it("rate limits user reconciliation and preserves access on provider errors", async () => {
    const dependencies = deps();
    dependencies.claim = vi.fn().mockResolvedValue(false);
    expect(
      (await createBillingReconcileHandler(dependencies)(request({}))).status,
    ).toBe(429);
    dependencies.claim = vi.fn().mockResolvedValue(true);
    dependencies.fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ error: "private-provider-details" }, { status: 500 }),
      );
    const response = await createBillingReconcileHandler(dependencies)(
      request({}),
    );
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private-provider-details");
    expect(dependencies.record).not.toHaveBeenCalled();
  });
  it("authenticates webhooks and persists them before verification", async () => {
    const dependencies = deps();
    const handle = createBillingWebhookHandler(dependencies);
    const event = {
      event: {
        id: "event",
        type: "RENEWAL",
        environment: "SANDBOX",
        app_user_id: actor,
      },
    };
    expect((await handle(request(event))).status).toBe(401);
    expect(dependencies.enqueue).not.toHaveBeenCalled();
    expect((await handle(request(event, "Bearer hook-secret"))).status).toBe(
      200,
    );
    expect(
      vi.mocked(dependencies.enqueue).mock.invocationCallOrder[0],
    ).toBeLessThan(vi.mocked(dependencies.fetch).mock.invocationCallOrder[0]!);
  });
  it("leaves a durable event for repair when verification fails", async () => {
    const dependencies = deps();
    dependencies.fetch = vi.fn().mockRejectedValue(new Error("secret"));
    const response = await createBillingWebhookHandler(dependencies)(
      request(
        {
          event: {
            id: "id",
            type: "RENEWAL",
            environment: "SANDBOX",
            app_user_id: actor,
          },
        },
        "Bearer hook-secret",
      ),
    );
    expect(response.status).toBe(503);
    expect(dependencies.enqueue).toHaveBeenCalled();
    expect(dependencies.record).not.toHaveBeenCalled();
  });
  it("repairs queued subscriptions with service credentials even when charging is disabled", async () => {
    const dependencies = deps();
    dependencies.authenticate = vi.fn().mockResolvedValue({ service: true });
    expect(
      (
        await createBillingReconcileHandler(dependencies)(
          request({ repair: true }),
        )
      ).status,
    ).toBe(200);
    expect(dependencies.cleanup).toHaveBeenCalled();
  });
});
