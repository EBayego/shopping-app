import type { OfferFreshness } from "./basket-comparison.ts";

export interface OfferFreshnessConfig {
  staleAfterMs: number;
  veryStaleAfterMs: number;
}

export const DEFAULT_OFFER_FRESHNESS: Readonly<OfferFreshnessConfig> = {
  staleAfterMs: 14 * 24 * 60 * 60 * 1_000,
  veryStaleAfterMs: 30 * 24 * 60 * 60 * 1_000,
};

export function classifyOfferFreshness(
  observedAt: Date | undefined,
  now: Date,
  config: OfferFreshnessConfig = DEFAULT_OFFER_FRESHNESS,
): OfferFreshness {
  const observedMs = observedAt?.getTime();
  if (observedMs === undefined || !Number.isFinite(observedMs))
    return "VERY_STALE";
  const ageMs = Math.max(0, now.getTime() - observedMs);
  if (ageMs < config.staleAfterMs) return "FRESH";
  if (ageMs < config.veryStaleAfterMs) return "STALE";
  return "VERY_STALE";
}
