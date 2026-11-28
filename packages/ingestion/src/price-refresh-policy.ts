import {
  classifyOfferFreshness,
  type OfferFreshness,
  type OfferFreshnessConfig,
} from "@shopping-app/domain";
import type { PriceRefreshCandidate } from "./types.js";

export type {
  OfferFreshness,
  OfferFreshnessConfig,
} from "@shopping-app/domain";

export interface PriceRefreshSelectionConfig extends OfferFreshnessConfig {
  recentUsageWindowMs: number;
}

export const DEFAULT_RECENT_USAGE_WINDOW_MS = 30 * 24 * 60 * 60 * 1_000;

export type PriceRefreshReason =
  "MANUAL" | "ACTIVE_LIST" | "RECENT_USAGE" | "STALE" | "VERY_STALE";

export interface SelectedPriceRefreshProduct extends PriceRefreshCandidate {
  freshness: OfferFreshness;
  reasons: readonly PriceRefreshReason[];
}

export function getOfferFreshness(
  observedAt: Date | undefined,
  now: Date,
  config: OfferFreshnessConfig,
): OfferFreshness {
  validateFreshnessConfig(config);
  return classifyOfferFreshness(observedAt, now, config);
}

export class PriceRefreshSelectionPolicy {
  private readonly config: PriceRefreshSelectionConfig;

  constructor(
    config: PriceRefreshSelectionConfig,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.config = config;
    validateFreshnessConfig(this.config);
    if (this.config.recentUsageWindowMs < 0) {
      throw new RangeError("recentUsageWindowMs must be non-negative");
    }
  }

  select(
    candidates: readonly PriceRefreshCandidate[],
    manualProductIds: readonly string[] = [],
  ): SelectedPriceRefreshProduct[] {
    const currentTime = this.now();
    const manual = new Set(manualProductIds);
    return candidates.flatMap((candidate) => {
      if (manual.size > 0 && !manual.has(candidate.retailerProductExternalId)) {
        return [];
      }
      const freshness = getOfferFreshness(
        candidate.offerObservedAt,
        currentTime,
        this.config,
      );
      const reasons: PriceRefreshReason[] = [];
      if (manual.has(candidate.retailerProductExternalId))
        reasons.push("MANUAL");
      if (candidate.inActiveList) reasons.push("ACTIVE_LIST");
      if (
        candidate.lastUsedAt !== undefined &&
        currentTime.getTime() - candidate.lastUsedAt.getTime() <=
          this.config.recentUsageWindowMs
      ) {
        reasons.push("RECENT_USAGE");
      }
      if (freshness === "STALE") reasons.push("STALE");
      if (freshness === "VERY_STALE") reasons.push("VERY_STALE");
      return reasons.length === 0 ? [] : [{ ...candidate, freshness, reasons }];
    });
  }
}

function validateFreshnessConfig(config: OfferFreshnessConfig): void {
  if (config.staleAfterMs < 0) {
    throw new RangeError("staleAfterMs must be non-negative");
  }
  if (config.veryStaleAfterMs <= config.staleAfterMs) {
    throw new RangeError("veryStaleAfterMs must be greater than staleAfterMs");
  }
}
