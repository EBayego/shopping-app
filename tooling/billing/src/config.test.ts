import { describe, expect, it, vi } from "vitest";
import {
  publishPolicy,
  readPolicy,
  readTarget,
  repairBilling,
} from "./config.js";

const env = {
  APP_ENV: "staging",
  SUPABASE_URL: "https://staging.supabase.co",
  PREMIUM_EXPECTED_SUPABASE_URL: "https://staging.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "private-server-key",
  PREMIUM_ENFORCEMENT_ENABLED: "false",
  BILLING_ENVIRONMENT: "sandbox",
};
const args = ["--environment", "staging"];
describe("premium configuration publication", () => {
  it("publishes free mode and confirms the value/version without returning keys", async () => {
    const target = readTarget(args, env);
    const policy = readPolicy(env, target);
    const result = {
      version: 2,
      enforcement_enabled: false,
      monthly_ai_limit: 50,
      billing_environment: "sandbox",
    };
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(() => Promise.resolve(Response.json(result)));
    expect(await publishPolicy(target, policy, request)).toEqual({
      environment: "staging",
      destination: env.SUPABASE_URL,
      enabled: false,
      version: 2,
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0]?.[0]).toBe(
      `${env.SUPABASE_URL}/rest/v1/rpc/publish_premium_policy`,
    );
  });
  it.each(["TRUE", "yes", "", undefined])(
    "rejects missing/invalid flags %j rather than switching policy",
    (flag) => {
      expect(() =>
        readPolicy(
          { ...env, PREMIUM_ENFORCEMENT_ENABLED: flag },
          readTarget(args, env),
        ),
      ).toThrow("true o false");
    },
  );
  it("requires an explicit readiness acknowledgement to enable billing", () => {
    expect(() =>
      readPolicy(
        { ...env, PREMIUM_ENFORCEMENT_ENABLED: "true" },
        readTarget(args, env),
      ),
    ).toThrow("PREMIUM_BILLING_READY");
    expect(
      readPolicy(
        {
          ...env,
          PREMIUM_ENFORCEMENT_ENABLED: "true",
          PREMIUM_BILLING_READY: "true",
        },
        readTarget(args, env),
      ).enabled,
    ).toBe(true);
  });
  it("rejects wrong targets, URL credentials, environment mismatches and sandbox production", () => {
    expect(() =>
      readTarget(args, { ...env, SUPABASE_URL: "https://other.supabase.co" }),
    ).toThrow();
    expect(() => readTarget(args, { ...env, APP_ENV: "production" })).toThrow();
    expect(() =>
      readTarget(args, {
        ...env,
        SUPABASE_URL: "https://user:pass@staging.supabase.co",
        PREMIUM_EXPECTED_SUPABASE_URL: "https://user:pass@staging.supabase.co",
      }),
    ).toThrow();
    const production = { ...env, APP_ENV: "production" };
    expect(() =>
      readPolicy(
        production,
        readTarget(["--environment", "production"], production),
      ),
    ).toThrow("BILLING_ENVIRONMENT");
  });
  it("detects failed readback and never discloses provider responses", async () => {
    const target = readTarget(args, env);
    const policy = readPolicy(env, target);
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(() => Promise.resolve(Response.json({ version: 1 })));
    await expect(publishPolicy(target, policy, request)).rejects.toThrow(
      "confirmar",
    );
    request.mockResolvedValue(
      Response.json({ secret: "private-server-key" }, { status: 403 }),
    );
    await expect(publishPolicy(target, policy, request)).rejects.toThrow("403");
  });
  it("repairs only against the explicitly selected environment", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ processed: 2, failed: 0 }));
    await expect(
      repairBilling(readTarget(args, env), request),
    ).resolves.toEqual({ processed: 2, failed: 0 });
    expect(request.mock.calls[0]?.[0]).toBe(
      `${env.SUPABASE_URL}/functions/v1/billing-reconcile`,
    );
    expect(request.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ repair: true }),
    );
  });
});
