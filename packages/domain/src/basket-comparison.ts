import type { ProductClassificationConfidence, ProductUnit } from "./models.ts";
import type { Retailer } from "./retailer.ts";

export type OfferFreshness = "FRESH" | "STALE" | "VERY_STALE";
export type BasketLineStatus =
  "MATCHED" | "NO_CONFIDENT_MATCH" | "UNAVAILABLE" | "INCOMPATIBLE_UNITS";

export interface BasketIntent {
  id: string;
  name: string;
  normalizedName?: string;
  conceptName?: string;
  updatedAt?: string;
  linkSource?: string;
  productConceptId?: string;
  requestedQuantity?: number;
  requestedUnit?: ProductUnit;
  packageCount?: number;
  packageSize?: number;
  packageUnit?: ProductUnit;
  totalAmount?: number;
  brandPreference?: string;
  variant?: string;
  defaultAmount?: number;
  defaultUnit?: ProductUnit;
  selectionPolicy?: "CHEAPEST_COVERING" | "CLOSEST_AMOUNT";
}

export interface BasketOfferCandidate {
  intentId: string;
  retailer: Retailer;
  productId: string;
  productName: string;
  offerId?: string;
  marketId?: string;
  observedAt?: string;
  locationApproximate?: boolean;
  brand?: string;
  classificationConfidence: ProductClassificationConfidence;
  classificationAccepted: boolean;
  standard: boolean;
  packageCount?: number;
  packageSize?: number;
  packageUnit?: ProductUnit;
  totalAmount?: number;
  variableWeight: boolean;
  normalPrice: number;
  promoPrice?: number;
  requiresMembership: boolean;
  available: boolean;
  freshness: OfferFreshness;
  pricePerUnit?: number;
  referenceUnit?: ProductUnit;
  promotionText?: string;
  promotionType?: string;
}

export interface BasketUnavailableItem {
  intentId: string;
  name: string;
  reason: Exclude<BasketLineStatus, "MATCHED">;
}

export interface BasketComparisonLine {
  intentId: string;
  requestedName: string;
  status: BasketLineStatus;
  productId?: string;
  offerId?: string;
  marketId?: string;
  productName?: string;
  commercialUnits?: number;
  suppliedAmount?: number;
  suppliedUnit?: ProductUnit;
  normalPrice?: number;
  promoPrice?: number;
  effectiveUnitPrice?: number;
  estimatedLineTotal?: number;
  normalizedPrice?: number;
  normalizedUnit?: "kg" | "l" | "unit";
  freshness?: OfferFreshness;
  requiresMembership?: boolean;
  membershipPriceNotApplied?: boolean;
  promotionText?: string;
  approximate: boolean;
}

export interface BasketComparison {
  retailer: Retailer;
  estimatedTotal: number;
  estimatedTotalIsApproximate: boolean;
  matchedItems: number;
  totalItems: number;
  coveragePercentage: number;
  unavailableItems: readonly BasketUnavailableItem[];
  staleItems: number;
  promoItems: number;
  lines: readonly BasketComparisonLine[];
}

export interface BasketComparisonOptions {
  memberships?: readonly Retailer[];
}

interface Amount {
  amount: number;
  unit: ProductUnit;
}

interface EvaluatedCandidate {
  candidate: BasketOfferCandidate;
  line: BasketComparisonLine;
  amountDifferenceRatio: number;
  preferAmountFit: boolean;
}

export function compareBaskets(
  intents: readonly BasketIntent[],
  candidates: readonly BasketOfferCandidate[],
  retailers: readonly Retailer[],
  options: BasketComparisonOptions = {},
): BasketComparison[] {
  const memberships = new Set(options.memberships ?? []);
  const uniqueRetailers = [...new Set(retailers)];
  const candidatesByRetailer = new Map<
    Retailer,
    Map<string, BasketOfferCandidate[]>
  >();
  for (const candidate of candidates) {
    let byIntent = candidatesByRetailer.get(candidate.retailer);
    if (!byIntent) {
      byIntent = new Map();
      candidatesByRetailer.set(candidate.retailer, byIntent);
    }
    const bucket = byIntent.get(candidate.intentId);
    if (bucket) bucket.push(candidate);
    else byIntent.set(candidate.intentId, [candidate]);
  }
  const comparisons = uniqueRetailers.map((retailer) => {
    const retailerCandidates = candidatesByRetailer.get(retailer);
    const lines = intents.map((intent) =>
      buildLine(
        intent,
        retailerCandidates?.get(intent.id) ?? [],
        memberships.has(retailer),
      ),
    );
    const matchedLines = lines.filter((line) => line.status === "MATCHED");
    const unavailableItems = lines.flatMap((line): BasketUnavailableItem[] =>
      line.status === "MATCHED"
        ? []
        : [
            {
              intentId: line.intentId,
              name: line.requestedName,
              reason: line.status,
            },
          ],
    );
    const estimatedTotal = roundMoney(
      matchedLines.reduce(
        (sum, line) => sum + (line.estimatedLineTotal ?? 0),
        0,
      ),
    );
    return {
      retailer,
      estimatedTotal,
      estimatedTotalIsApproximate: matchedLines.some(
        (line) => line.approximate,
      ),
      matchedItems: matchedLines.length,
      totalItems: intents.length,
      coveragePercentage:
        intents.length === 0
          ? 100
          : Math.round((matchedLines.length / intents.length) * 100),
      unavailableItems,
      staleItems: matchedLines.filter(
        (line) => line.freshness !== undefined && line.freshness !== "FRESH",
      ).length,
      promoItems: matchedLines.filter((line) => line.promoPrice !== undefined)
        .length,
      lines,
    } satisfies BasketComparison;
  });
  return comparisons.sort(compareBasketRanking);
}

/** Coverage dominates ranking; freshness is compared before price. */
export function compareBasketRanking(
  left: BasketComparison,
  right: BasketComparison,
): number {
  if (left.coveragePercentage !== right.coveragePercentage) {
    return right.coveragePercentage - left.coveragePercentage;
  }
  const leftVeryStale = countVeryStale(left);
  const rightVeryStale = countVeryStale(right);
  if (leftVeryStale !== rightVeryStale) return leftVeryStale - rightVeryStale;
  if (left.staleItems !== right.staleItems) {
    return left.staleItems - right.staleItems;
  }
  if (left.estimatedTotal !== right.estimatedTotal) {
    return left.estimatedTotal - right.estimatedTotal;
  }
  return left.retailer.localeCompare(right.retailer);
}

function buildLine(
  intent: BasketIntent,
  candidates: readonly BasketOfferCandidate[],
  hasMembership: boolean,
): BasketComparisonLine {
  let eligible = candidates.filter(
    (candidate) =>
      candidate.classificationAccepted &&
      candidate.classificationConfidence !== "LOW" &&
      matchesPreference(intent.brandPreference, candidate.brand) &&
      matchesVariantPreference(intent.variant, candidate.productName),
  );
  if (eligible.length === 0) return unmatchedLine(intent, "NO_CONFIDENT_MATCH");

  if (intent.brandPreference === undefined && intent.variant === undefined) {
    const standard = eligible.filter((candidate) => candidate.standard);
    if (standard.length > 0) eligible = standard;
  }

  const available = eligible.filter((candidate) => candidate.available);
  if (available.length === 0) return unmatchedLine(intent, "UNAVAILABLE");

  const evaluated = available.flatMap((candidate) => {
    const result = evaluateCandidate(intent, candidate, hasMembership);
    return result === undefined ? [] : [{ candidate, ...result }];
  });
  if (evaluated.length === 0) {
    return unmatchedLine(intent, "INCOMPATIBLE_UNITS");
  }
  evaluated.sort(compareCandidates);
  return evaluated[0]?.line ?? unmatchedLine(intent, "INCOMPATIBLE_UNITS");
}

function evaluateCandidate(
  intent: BasketIntent,
  candidate: BasketOfferCandidate,
  hasMembership: boolean,
): Omit<EvaluatedCandidate, "candidate"> | undefined {
  const demand = requestedAmount(intent);
  const supply = packageAmount(candidate, demand);
  if (!compatible(demand.unit, supply.unit)) return undefined;

  const demandBase = toBase(demand);
  const supplyBase = toBase(supply);
  const preferAmountFit = intent.selectionPolicy === "CLOSEST_AMOUNT";
  const requestedCommercialUnits = demandBase.amount / supplyBase.amount;
  const commercialUnits = Math.max(
    1,
    preferAmountFit
      ? Math.round(requestedCommercialUnits)
      : Math.ceil(requestedCommercialUnits),
  );
  const amountDifferenceRatio =
    Math.abs(supplyBase.amount * commercialUnits - demandBase.amount) /
    demandBase.amount;
  const membershipPriceNotApplied =
    candidate.promoPrice !== undefined &&
    candidate.requiresMembership &&
    !hasMembership;
  const effectiveUnitPrice =
    candidate.promoPrice !== undefined && !membershipPriceNotApplied
      ? candidate.promoPrice
      : candidate.normalPrice;
  const catchweightUnitPrice = normalizedPrice(candidate, effectiveUnitPrice);
  const estimatedLineTotal = candidate.variableWeight
    ? catchweightUnitPrice === undefined
      ? effectiveUnitPrice * commercialUnits
      : catchweightUnitPrice.price *
        normalizeAmount(
          supplyBase.amount * commercialUnits,
          catchweightUnitPrice.unit,
        )
    : effectiveUnitPrice * commercialUnits;
  const normalized = normalizedPrice(candidate, effectiveUnitPrice);
  return {
    line: {
      intentId: intent.id,
      requestedName: intent.name,
      status: "MATCHED",
      productId: candidate.productId,
      ...(candidate.offerId === undefined
        ? {}
        : { offerId: candidate.offerId }),
      ...(candidate.marketId === undefined
        ? {}
        : { marketId: candidate.marketId }),
      productName: candidate.productName,
      commercialUnits,
      suppliedAmount: roundQuantity(supply.amount * commercialUnits),
      suppliedUnit: supply.unit,
      normalPrice: candidate.normalPrice,
      ...(candidate.promoPrice === undefined
        ? {}
        : { promoPrice: candidate.promoPrice }),
      effectiveUnitPrice,
      estimatedLineTotal: roundMoney(estimatedLineTotal),
      ...(normalized === undefined
        ? {}
        : {
            normalizedPrice: normalized.price,
            normalizedUnit: normalized.unit,
          }),
      freshness: candidate.freshness,
      requiresMembership: candidate.requiresMembership,
      membershipPriceNotApplied,
      ...(candidate.promotionText === undefined
        ? {}
        : { promotionText: candidate.promotionText }),
      approximate:
        candidate.variableWeight ||
        ((intent.requestedUnit ?? "unit") === "unit" &&
          intent.defaultUnit !== undefined &&
          intent.defaultUnit !== "unit"),
    },
    amountDifferenceRatio,
    preferAmountFit,
  };
}

function requestedAmount(intent: BasketIntent): Amount {
  if (intent.totalAmount !== undefined && intent.packageUnit !== undefined) {
    return { amount: intent.totalAmount, unit: intent.packageUnit };
  }
  if (
    intent.packageCount !== undefined &&
    intent.packageSize !== undefined &&
    intent.packageUnit !== undefined
  ) {
    return {
      amount: intent.packageCount * intent.packageSize,
      unit: intent.packageUnit,
    };
  }
  if (
    (intent.requestedUnit ?? "unit") === "unit" &&
    intent.defaultAmount !== undefined &&
    intent.defaultUnit !== undefined
  ) {
    return {
      amount: (intent.requestedQuantity ?? 1) * intent.defaultAmount,
      unit: intent.defaultUnit,
    };
  }
  return {
    amount: intent.requestedQuantity ?? 1,
    unit: intent.requestedUnit ?? "unit",
  };
}

function packageAmount(
  candidate: BasketOfferCandidate,
  requested?: Amount,
): Amount {
  if (
    candidate.totalAmount !== undefined &&
    candidate.packageUnit !== undefined
  ) {
    return { amount: candidate.totalAmount, unit: candidate.packageUnit };
  }
  if (
    candidate.packageSize !== undefined &&
    candidate.packageUnit !== undefined
  ) {
    return {
      amount: candidate.packageSize * (candidate.packageCount ?? 1),
      unit: candidate.packageUnit,
    };
  }
  if (candidate.packageCount !== undefined) {
    return { amount: candidate.packageCount, unit: "unit" };
  }
  if (
    candidate.variableWeight &&
    requested !== undefined &&
    candidate.referenceUnit !== undefined &&
    compatible(requested.unit, candidate.referenceUnit)
  ) {
    return requested;
  }
  return { amount: 1, unit: "unit" };
}

function normalizedPrice(
  candidate: BasketOfferCandidate,
  effectiveUnitPrice: number,
): { price: number; unit: "kg" | "l" | "unit" } | undefined {
  if (
    candidate.pricePerUnit !== undefined &&
    candidate.referenceUnit !== undefined
  ) {
    const unit = displayUnit(candidate.referenceUnit);
    const factor =
      candidate.referenceUnit === "g" || candidate.referenceUnit === "ml"
        ? 1000
        : 1;
    return { price: roundMoney(candidate.pricePerUnit * factor), unit };
  }
  const supply = toBase(packageAmount(candidate));
  const unit = displayUnit(supply.unit);
  return {
    price: roundMoney(
      effectiveUnitPrice / normalizeAmount(supply.amount, unit),
    ),
    unit,
  };
}

function compareCandidates(
  left: EvaluatedCandidate,
  right: EvaluatedCandidate,
): number {
  if (left.preferAmountFit || right.preferAmountFit) {
    const amountFit = left.amountDifferenceRatio - right.amountDifferenceRatio;
    if (amountFit !== 0) return amountFit;
  }
  const price =
    (left.line.estimatedLineTotal ?? Number.POSITIVE_INFINITY) -
    (right.line.estimatedLineTotal ?? Number.POSITIVE_INFINITY);
  if (price !== 0) return price;
  const freshness =
    freshnessRank(left.candidate.freshness) -
    freshnessRank(right.candidate.freshness);
  if (freshness !== 0) return freshness;
  return (
    confidenceRank(right.candidate.classificationConfidence) -
    confidenceRank(left.candidate.classificationConfidence)
  );
}

function unmatchedLine(
  intent: BasketIntent,
  status: Exclude<BasketLineStatus, "MATCHED">,
): BasketComparisonLine {
  return {
    intentId: intent.id,
    requestedName: intent.name,
    status,
    approximate: false,
  };
}

function compatible(left: ProductUnit, right: ProductUnit): boolean {
  return unitFamily(left) === unitFamily(right);
}

function unitFamily(unit: ProductUnit): "mass" | "volume" | "unit" {
  if (unit === "g" || unit === "kg") return "mass";
  if (unit === "ml" || unit === "l") return "volume";
  return "unit";
}

function toBase(value: Amount): Amount {
  if (value.unit === "kg") return { amount: value.amount * 1000, unit: "g" };
  if (value.unit === "l") return { amount: value.amount * 1000, unit: "ml" };
  return value;
}

function displayUnit(unit: ProductUnit): "kg" | "l" | "unit" {
  if (unit === "g" || unit === "kg") return "kg";
  if (unit === "ml" || unit === "l") return "l";
  return "unit";
}

function normalizeAmount(
  amountInBaseUnit: number,
  unit: "kg" | "l" | "unit",
): number {
  return unit === "unit" ? amountInBaseUnit : amountInBaseUnit / 1000;
}

function countVeryStale(comparison: BasketComparison): number {
  return comparison.lines.filter((line) => line.freshness === "VERY_STALE")
    .length;
}

function freshnessRank(value: OfferFreshness): number {
  return value === "FRESH" ? 0 : value === "STALE" ? 1 : 2;
}

function confidenceRank(value: ProductClassificationConfidence): number {
  return value === "HIGH" ? 2 : value === "MEDIUM" ? 1 : 0;
}

function matchesPreference(
  preference: string | undefined,
  candidate: string | undefined,
): boolean {
  if (preference === undefined) return true;
  if (candidate === undefined) return false;
  return normalizeComparable(candidate).includes(
    normalizeComparable(preference),
  );
}

function matchesVariantPreference(
  preference: string | undefined,
  candidate: string,
): boolean {
  if (preference === undefined) return true;
  const supplied = ` ${normalizeComparable(candidate)
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
  // Preserve negation and multiword attributes while allowing independent
  // attributes to appear in a different order on the retailer's label.
  const requirements: string[] = [];
  const remaining = normalizeComparable(preference).replace(
    /\b(?:sin (?:lactosa|gluten|azucar)|con azucar|en aceite de oliva|al natural|virgen extra)\b/g,
    (phrase) => {
      requirements.push(phrase);
      return " ";
    },
  );
  requirements.push(...(remaining.match(/[a-z0-9]+/g) ?? []));
  return requirements.every((requirement) =>
    supplied.includes(` ${requirement} `),
  );
}

function normalizeComparable(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es-ES");
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function roundQuantity(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}
