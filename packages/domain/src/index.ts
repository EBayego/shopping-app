export type {
  Market,
  ProductClassificationConfidence,
  ProductOffer,
  ProductUnit,
  PromotionType,
  ProviderHealth,
  ProviderHealthStatus,
  RetailerCategory,
  RetailerProduct,
} from "./models.ts";
export { isRetailer, RETAILERS } from "./retailer.ts";
export type { Retailer } from "./retailer.ts";
export { planAutomaticProductLinks } from "./automatic-product-links.ts";
export { matchesProductLink } from "./product-link-matching.ts";
export type {
  AutomaticProductLinkChoice,
  AutomaticProductLinkPlan,
} from "./automatic-product-links.ts";
export { compareBasketRanking, compareBaskets } from "./basket-comparison.ts";
export {
  classifyOfferFreshness,
  DEFAULT_OFFER_FRESHNESS,
} from "./offer-freshness.ts";
export type { OfferFreshnessConfig } from "./offer-freshness.ts";
export type {
  BasketComparison,
  BasketComparisonLine,
  BasketComparisonOptions,
  BasketIntent,
  BasketLineStatus,
  BasketOfferCandidate,
  BasketUnavailableItem,
  OfferFreshness,
} from "./basket-comparison.ts";
