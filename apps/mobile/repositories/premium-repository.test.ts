import { describe, expect, it } from "vitest";
import { getPremiumStatus, parsePremiumStatus } from "./premium-repository";
import { getSupabaseClient } from "../services/supabase";
import { vi } from "vitest";
vi.mock("../services/supabase", () => ({ getSupabaseClient: vi.fn() }));
const status = {
  actorId: "user",
  enforcementEnabled: false,
  policyVersion: 1,
  active: false,
  accountLinked: false,
  canUseAi: true,
  canUseTemplates: true,
  aiMonthlyLimit: null,
  aiRemaining: null,
  periodEnd: null,
  hasSubscription: false,
  verificationRequired: false,
};
describe("premium status parsing", () => {
  it("accepts explicit server free mode with no billing setup", () => {
    expect(parsePremiumStatus(status)).toEqual(status);
  });
  it("rejects a response for a different account before it can enter an old query cache", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValue({
        data: { ...status, actorId: "new-user" },
        error: null,
      });
    vi.mocked(getSupabaseClient).mockReturnValue({
      rpc,
    } as unknown as ReturnType<typeof getSupabaseClient>);
    await expect(getPremiumStatus("previous-user")).rejects.toThrow(
      "cuenta ha cambiado",
    );
  });
  it.each([
    {},
    null,
    { ...status, enforcementEnabled: "false" },
    { ...status, aiRemaining: -1 },
    { ...status, periodEnd: "invalid" },
  ])("rejects malformed access rather than treating it as free", (value) => {
    expect(() => parsePremiumStatus(value)).toThrow();
  });
});
