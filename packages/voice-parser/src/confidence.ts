import type { ShoppingIntentConfidence } from "./types.ts";

export interface ConfidenceEvidence {
  hasProduct: boolean;
  hasExplicitMeasurement: boolean;
  hasPackaging: boolean;
  hasCount: boolean;
  incomplete: boolean;
  ambiguousFraction: boolean;
  knownBareProduct: boolean;
  unexpectedStructure: boolean;
  uncertainAttributes: boolean;
  corrected: boolean;
}

export function confidenceDetails(evidence: ConfidenceEvidence) {
  const product: ShoppingIntentConfidence =
    !evidence.hasProduct || !evidence.knownBareProduct ? "LOW" : "HIGH";
  const quantity: ShoppingIntentConfidence =
    evidence.incomplete ||
    evidence.ambiguousFraction ||
    evidence.unexpectedStructure
      ? "LOW"
      : evidence.hasExplicitMeasurement ||
          evidence.hasPackaging ||
          evidence.hasCount
        ? "HIGH"
        : "MEDIUM";
  const attributes: ShoppingIntentConfidence = evidence.uncertainAttributes
    ? "LOW"
    : "HIGH";
  const segmentation: ShoppingIntentConfidence = evidence.unexpectedStructure
    ? "LOW"
    : evidence.corrected
      ? "MEDIUM"
      : "HIGH";
  return { product, quantity, attributes, segmentation };
}

export function classifyConfidence(
  evidence: ConfidenceEvidence,
): ShoppingIntentConfidence {
  if (
    !evidence.hasProduct ||
    evidence.incomplete ||
    evidence.ambiguousFraction ||
    evidence.unexpectedStructure ||
    !evidence.knownBareProduct ||
    evidence.uncertainAttributes
  ) {
    return "LOW";
  }
  if (evidence.corrected) return "MEDIUM";
  if (evidence.hasExplicitMeasurement || evidence.hasPackaging) return "HIGH";
  if (evidence.hasCount || evidence.knownBareProduct) return "MEDIUM";
  return "LOW";
}
