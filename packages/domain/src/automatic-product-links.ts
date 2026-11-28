import {
  compareBaskets,
  type BasketIntent,
  type BasketOfferCandidate,
} from "./basket-comparison.ts";
import { matchesProductLink } from "./product-link-matching.ts";

export interface AutomaticProductLinkChoice {
  intentId: string;
  updatedAt: string;
  productId: string;
  marketId: string;
  observedAt: string;
}
export interface AutomaticProductLinkPlan {
  choices: AutomaticProductLinkChoice[];
  unresolvedIds: string[];
  preservedManual: number;
}

/** Same quantity and membership arithmetic as basket comparison, with a distinct
 * cheapest-covering policy. Broad/ambiguous concepts never override the user's words. */
export function planAutomaticProductLinks(
  intents: readonly BasketIntent[],
  candidates: readonly BasketOfferCandidate[],
): AutomaticProductLinkPlan {
  const plan: AutomaticProductLinkPlan = {
    choices: [],
    unresolvedIds: [],
    preservedManual: 0,
  };
  const candidatesByIntent = new Map<string, BasketOfferCandidate[]>();
  for (const candidate of candidates) {
    const group = candidatesByIntent.get(candidate.intentId);
    if (group) group.push(candidate);
    else candidatesByIntent.set(candidate.intentId, [candidate]);
  }
  for (const intent of intents) {
    if (intent.linkSource === "manual") {
      plan.preservedManual++;
      continue;
    }
    const name = intent.normalizedName ?? intent.name;
    const query = [name, intent.variant, intent.brandPreference]
      .filter(Boolean)
      .join(" ");
    // Generic meat can be explored manually. Automatic linking needs a species.
    if (
      intent.conceptName === "carne" &&
      !/\b(?:pollo|pavo|cerdo|ternera|vacuno|cordero|conejo|pato|buey)\b/i.test(
        query,
      )
    ) {
      plan.unresolvedIds.push(intent.id);
      continue;
    }
    const eligible = (candidatesByIntent.get(intent.id) ?? []).filter(
      (candidate) =>
        candidate.intentId === intent.id &&
        candidate.classificationAccepted &&
        candidate.classificationConfidence === "HIGH" &&
        candidate.freshness !== "VERY_STALE" &&
        !candidate.locationApproximate &&
        candidate.available &&
        candidate.offerId &&
        candidate.marketId &&
        candidate.observedAt &&
        (intent.variant !== undefined ||
          intent.brandPreference !== undefined ||
          candidate.standard) &&
        matchesProductLink(query, {
          name: candidate.productName,
          brand: candidate.brand,
        }),
    );
    // A generic mass/volume product needs a reference amount before comparing packs.
    const comparable = eligible
      .filter((candidate) => {
        if (intent.requestedUnit && intent.requestedUnit !== "unit")
          return true;
        if (intent.packageUnit && (intent.totalAmount || intent.packageSize))
          return true;
        if (intent.defaultAmount && intent.defaultUnit) return true;
        return (
          candidate.packageUnit === undefined ||
          candidate.packageUnit === "unit"
        );
      })
      .map((candidate) => {
        if (
          !candidate.promotionType ||
          ["fixed_price", "percentage"].includes(candidate.promotionType)
        )
          return candidate;
        // Conditional multibuy/coupon rules are not modeled by the catalog contract.
        const regularPrice = { ...candidate };
        delete regularPrice.promoPrice;
        delete regularPrice.pricePerUnit;
        return regularPrice;
      });
    const retailers = [
      ...new Set(comparable.map((candidate) => candidate.retailer)),
    ];
    const lines = compareBaskets(
      [{ ...intent, selectionPolicy: "CHEAPEST_COVERING" }],
      comparable,
      retailers,
    )
      .flatMap((basket) => basket.lines)
      .filter((line) => line.status === "MATCHED")
      .sort(
        (a, b) =>
          (a.estimatedLineTotal ?? Infinity) -
            (b.estimatedLineTotal ?? Infinity) ||
          (a.offerId ?? "").localeCompare(b.offerId ?? ""),
      );
    const best = lines[0];
    const candidate = comparable.find((item) => item.offerId === best?.offerId);
    if (
      !best ||
      !candidate?.marketId ||
      !candidate.observedAt ||
      !intent.updatedAt
    ) {
      plan.unresolvedIds.push(intent.id);
      continue;
    }
    plan.choices.push({
      intentId: intent.id,
      updatedAt: intent.updatedAt,
      productId: candidate.productId,
      marketId: candidate.marketId,
      observedAt: candidate.observedAt,
    });
  }
  return plan;
}
