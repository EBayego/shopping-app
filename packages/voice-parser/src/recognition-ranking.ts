import { parseShoppingIntents } from "./parser.ts";
import { findVariants } from "./lexicon.ts";
import {
  correctLikelyRecognitionErrors,
  removeSpeechNoise,
} from "./speech-noise.ts";
import { normalize, tokenize } from "./text.ts";

export interface RecognitionAlternative {
  transcript: string;
  confidence?: number;
}

export interface RankedRecognition {
  transcript: string;
  needsReview: boolean;
}

// Bounded domain evidence (30%) cannot swamp strong acoustic evidence (70%).
// Native confidence -1/NaN/absent means unavailable, never an actual probability.
export function rankRecognitionAlternatives(
  alternatives: readonly RecognitionAlternative[],
): RankedRecognition {
  return rankAlternatives(alternatives, new Map());
}

export function createRecognitionRanker(): (
  alternatives: readonly RecognitionAlternative[],
) => RankedRecognition {
  const cache = new Map<string, TranscriptAssessment>();
  return (alternatives) => rankAlternatives(alternatives, cache);
}

interface TranscriptAssessment {
  domainScore: number;
  signature: string;
}

function rankAlternatives(
  alternatives: readonly RecognitionAlternative[],
  cache: Map<string, TranscriptAssessment>,
): RankedRecognition {
  const seen = new Set<string>();
  const unique = alternatives.slice(0, 3).flatMap((alternative, index) => {
    const transcript = alternative.transcript.trim().replace(/\s+/g, " ");
    const key = normalize(transcript);
    if (!key || seen.has(key)) return [];
    seen.add(key);
    return [{ ...alternative, transcript, key, index }];
  });
  // Most interim events have a single candidate: no parsing or ranking needed.
  if (unique.length <= 1)
    return { transcript: unique[0]?.transcript ?? "", needsReview: false };
  const ranked = unique
    .map(({ transcript, key, index, confidence }) => {
      let assessment = cache.get(key);
      if (!assessment) {
        assessment = assessTranscript(transcript);
        if (key.length <= 8000) {
          if (cache.size >= 64) cache.delete(cache.keys().next().value!);
          cache.set(key, assessment);
        }
      }
      const acoustic =
        typeof confidence === "number" &&
        Number.isFinite(confidence) &&
        confidence >= 0 &&
        confidence <= 1
          ? confidence
          : 0.5;
      const score =
        acoustic * 0.7 + assessment.domainScore * 0.3 - index * 0.005;
      return { transcript, score, signature: assessment.signature };
    })
    .sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const competing = ranked.find((item) => item.signature !== best?.signature);
  return {
    transcript: best?.transcript ?? "",
    needsReview: Boolean(
      best && competing && best.score - competing.score < 0.08,
    ),
  };
}

function assessTranscript(transcript: string): TranscriptAssessment {
  const drafts = parseShoppingIntents(transcript);
  const tokens = removeSpeechNoise(tokenize(transcript));
  const corrected = correctLikelyRecognitionErrors(tokens);
  const hasRecognitionCorrection = corrected.some(
    (token, tokenIndex) => token !== tokens[tokenIndex],
  );
  const quality = drafts.length
    ? drafts.reduce(
        (sum, draft) =>
          sum +
          (draft.localConfidence?.product === "HIGH" ? 0.65 : 0) +
          (draft.localConfidence?.quantity === "HIGH" ? 0.2 : 0.1) +
          (draft.localConfidence?.attributes === "HIGH" ? 0.1 : 0) +
          (draft.localConfidence?.segmentation === "HIGH" ? 0.05 : 0),
        0,
      ) / drafts.length
    : 0;
  const signature = JSON.stringify(
    drafts.map((draft) => [
      draft.product,
      draft.variant
        ? canonicalVariant(draft.variant, draft.product)
        : undefined,
      draft.brandPreference,
      draft.requestedQuantity,
      draft.requestedUnit,
      draft.packageCount,
      draft.packageSize,
      draft.packageUnit,
      draft.packageType,
    ]),
  );
  return {
    domainScore: quality - (hasRecognitionCorrection ? 0.8 : 0),
    signature: drafts.length ? signature : normalize(transcript),
  };
}

function canonicalVariant(
  variant: string,
  product: string | undefined,
): string {
  const tokens = tokenize(variant);
  const matches = findVariants(tokens, product?.split(" ")[0]);
  return matches.reduce((sum, match) => sum + match.length, 0) === tokens.length
    ? [...new Set(matches.map((match) => match.value))].sort().join("|")
    : normalize(variant);
}
