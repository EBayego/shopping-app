import { expect, it } from "vitest";
import { classifyOfferFreshness } from "./offer-freshness.ts";

it("changes the warning exactly at fourteen and thirty days", () => {
  const now = new Date("2026-11-15T12:00:00Z");
  const stale = new Date("2026-11-01T12:00:00Z");
  const veryStale = new Date("2026-10-16T12:00:00Z");

  expect(classifyOfferFreshness(new Date(stale.getTime() + 1), now)).toBe(
    "FRESH",
  );
  expect(classifyOfferFreshness(stale, now)).toBe("STALE");
  expect(classifyOfferFreshness(new Date(veryStale.getTime() + 1), now)).toBe(
    "STALE",
  );
  expect(classifyOfferFreshness(veryStale, now)).toBe("VERY_STALE");
});
