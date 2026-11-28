import { classifyConfidence, confidenceDetails } from "./confidence.ts";
import { calculateIntentTotal } from "./amounts.ts";
import { applySpokenCorrection } from "./corrections.ts";
import { suggestLocalProductConcepts } from "./concept-resolution.ts";
import {
  COLLECTIVE_QUANTITIES,
  CONTAINER_ALIASES,
  CONTAINER_TYPES,
  findBrand,
  findVariants,
  isKnownProduct,
  isAttributeContinuation,
  PRODUCT_ALIASES,
  removeSequence,
  UNIT_ALIASES,
} from "./lexicon.ts";
import { parseNumberAt } from "./numbers.ts";
import { parseQuantity, type Quantity } from "./quantity.ts";
import { normalize, tokenize } from "./text.ts";
import {
  correctLikelyRecognitionErrors,
  removeSpeechNoise,
} from "./speech-noise.ts";
import { splitTranscript } from "./splitter.ts";
import type {
  ShoppingIntentDraft,
  ShoppingIntentUnit,
  ShoppingPackageType,
} from "./types.ts";

const LEADING_FILLERS = new Set([
  "agrega",
  "anademe",
  "apunta",
  "apuntame",
  "comprar",
  "quiero",
  "necesito",
  "compra",
  "comprame",
  "dame",
  "gustaria",
  "anadir",
  "me",
  "pon",
  "anade",
]);
const NON_PRODUCT_PHRASES = new Set([
  "hola",
  "gracias",
  "adios",
  "por favor",
  "dos por uno",
]);

interface MutableDraft {
  rawText: string;
  product?: string;
  variant?: string;
  brandPreference?: string;
  requestedQuantity?: number;
  requestedUnit?: ShoppingIntentUnit;
  packageCount?: number;
  packageSize?: number;
  packageUnit?: ShoppingIntentUnit;
  totalAmount?: number;
  packageType?: ShoppingPackageType;
}

export function parseShoppingIntents(text: string): ShoppingIntentDraft[] {
  return parseItems(text);
}

export function parseShoppingIntentSegments(
  rawSegments: readonly string[],
): ShoppingIntentDraft[] {
  const segments = rawSegments
    .map((segment) => segment.trim())
    .filter((segment) => removeSpeechNoise(tokenize(segment)).length > 0);
  if (segments.length === 0) return [];
  if (segments.length === 1) return parseShoppingIntents(segments[0] ?? "");

  // Bounded dynamic programming: compare at most four spans at each boundary.
  // Parse each span once, rather than recursively reparsing every suffix.
  const best = new Map<
    number,
    { score: number; drafts: ShoppingIntentDraft[]; next: number }
  >();
  best.set(segments.length, { score: 0, drafts: [], next: segments.length });
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    let text = segments[index] ?? "";
    let choice = {
      score: Number.NEGATIVE_INFINITY,
      drafts: [] as ShoppingIntentDraft[],
      next: index + 1,
    };
    let currentDraft: ShoppingIntentDraft | undefined;
    for (
      let end = index;
      end < Math.min(segments.length, index + 4);
      end += 1
    ) {
      if (end > index) {
        const next = segments[end] ?? "";
        if (startsNewItemAfterSpuriousConnector(text, next)) break;
        const nextTokens = removeSpeechNoise(tokenize(next));
        const last = tokenize(text).at(-1);
        const continuation =
          currentDraft?.product === undefined ||
          ["y", "de", "del", "no", "mejor", "perdon", "rectifico"].includes(
            last ?? "",
          ) ||
          isContinuationSegment(next) ||
          isAttributeContinuation(currentDraft?.product ?? "", nextTokens) ||
          PRODUCT_ALIASES.has(
            `${currentDraft?.product ?? ""} ${nextTokens.join(" ")}`,
          );
        if (!continuation) break;
        text = `${text} ${next}`;
      }
      const nextSegment = segments[end + 1];
      const drafts = parseItems(
        nextSegment && startsNewItemAfterSpuriousConnector(text, nextSegment)
          ? text.replace(/\s+(?:de|del)\s*$/i, "")
          : text,
      );
      const tail = best.get(end + 1)!;
      currentDraft = drafts.at(-1);
      const score =
        (drafts.length
          ? drafts.reduce((sum, draft) => sum + segmentationScore(draft), 0)
          : -3) +
        tail.score -
        (end - index) * 0.1;
      if (score > choice.score) choice = { score, drafts, next: end + 1 };
    }
    best.set(index, choice);
  }
  const result: ShoppingIntentDraft[] = [];
  for (let index = 0; index < segments.length;) {
    const choice = best.get(index)!;
    result.push(...choice.drafts);
    index = choice.next;
  }
  return result;
}

function segmentationScore(draft: ShoppingIntentDraft): number {
  const evidence = draft.localConfidence;
  return (
    (evidence?.product === "HIGH" ? 3 : -3) +
    (evidence?.quantity === "HIGH" ? 1 : 0) +
    (evidence?.attributes === "HIGH" ? 1 : 0) -
    (draft.product === undefined ? 2 : 0)
  );
}

function parseItems(text: string): ShoppingIntentDraft[] {
  if (text.trim() === "") return [];
  return splitTranscript(text)
    .map((item) => parseItem(item))
    .filter((draft): draft is ShoppingIntentDraft => draft !== undefined);
}

function parseItem(rawItem: string): ShoppingIntentDraft | undefined {
  const rawText = rawItem.trim();
  let tokens = correctLikelyRecognitionErrors(
    removeSpeechNoise(tokenize(rawText)),
  );
  while (tokens[0] !== undefined && LEADING_FILLERS.has(tokens[0]))
    tokens = tokens.slice(1);
  if (tokens[0] === "y" && tokens.length > 1) tokens = tokens.slice(1);
  if (tokens[0] === "de") tokens = tokens.slice(1);
  if (
    /^(?:llama(?:r)?|abre|abrir|enciende|pon musica|que hora|como estas)\b/.test(
      tokens.join(" "),
    )
  )
    return undefined;
  if (tokens.length === 0 || NON_PRODUCT_PHRASES.has(tokens.join(" ")))
    return undefined;
  const correction = applySpokenCorrection(tokens);
  tokens = correction.tokens;

  const draft: MutableDraft = { rawText };
  let cursor = 0;
  let hasMeasurement = false;
  let hasPackaging = false;
  let hasCount = false;
  let hasCollective = false;
  let ambiguousFraction = false;
  let conflictingPackageSizes = false;

  const leadingNumber = parseNumberAt(tokens, cursor);
  if (leadingNumber !== undefined) {
    cursor += leadingNumber.consumed;
    if (tokens[cursor] === "de" && unitAt(tokens, cursor + 1) !== undefined)
      cursor += 1;
    const container = CONTAINER_ALIASES[tokens[cursor] ?? ""];
    const collective = COLLECTIVE_QUANTITIES[tokens[cursor] ?? ""];
    if (collective !== undefined) {
      draft.requestedQuantity = leadingNumber.value * collective;
      draft.requestedUnit = "unit";
      draft.totalAmount = draft.requestedQuantity;
      hasCount = true;
      hasCollective = true;
      cursor += 1;
      if (tokens[cursor] === "de" || tokens[cursor] === "del") cursor += 1;
    } else if (container !== undefined) {
      draft.packageCount = leadingNumber.value;
      const packageType = CONTAINER_TYPES[tokens[cursor] ?? ""];
      if (packageType) draft.packageType = packageType;
      hasPackaging = true;
      cursor += 1;
      if (tokens[cursor] === "de") cursor += 1;
    } else {
      const quantity = parseQuantity(tokens, 0);
      if (quantity !== undefined) {
        draft.requestedQuantity = quantity.value;
        draft.requestedUnit = quantity.unit;
        draft.totalAmount = quantity.value;
        hasMeasurement = quantity.unit !== "unit";
        hasCount = quantity.unit === "unit";
        cursor = quantity.next;
        if (tokens[cursor] === "de") cursor += 1;
      } else {
        draft.requestedQuantity = leadingNumber.value;
        draft.requestedUnit = "unit";
        hasCount = true;
      }
    }
    ambiguousFraction =
      leadingNumber.fraction &&
      !hasMeasurement &&
      !hasPackaging &&
      !hasCollective;
  } else {
    const implicitContainer = CONTAINER_ALIASES[tokens[cursor] ?? ""];
    if (implicitContainer !== undefined) {
      draft.packageCount = 1;
      const packageType = CONTAINER_TYPES[tokens[cursor] ?? ""];
      if (packageType) draft.packageType = packageType;
      hasPackaging = true;
      cursor += 1;
      if (tokens[cursor] === "de" || tokens[cursor] === "del") cursor += 1;
    }
  }

  let productTokens = tokens.slice(cursor);
  if (hasPackaging) {
    let nestedContainer = parseNestedContainer(productTokens);
    while (nestedContainer !== undefined) {
      draft.packageCount = (draft.packageCount ?? 1) * nestedContainer.count;
      draft.packageType = nestedContainer.type;
      productTokens = productTokens.slice(nestedContainer.next);
      if (productTokens[0] === "de") productTokens = productTokens.slice(1);
      nestedContainer = parseNestedContainer(productTokens);
    }
    const inner = parseQuantity(productTokens, 0, true);
    if (inner !== undefined) {
      draft.packageSize = inner.value;
      draft.packageUnit = inner.unit;
      draft.totalAmount = (draft.packageCount ?? 1) * inner.value;
      productTokens = productTokens.slice(inner.next);
      if (productTokens[0] === "de") productTokens = productTokens.slice(1);
    }
  }

  const trailing = findTrailingQuantity(productTokens);
  if (trailing !== undefined) {
    if (trailing.packaging) {
      if (draft.packageSize !== undefined) {
        if (draft.packageUnit === "unit" && trailing.quantity.unit !== "unit") {
          // A multipack of six yogurts of 125 g means six individual portions.
          draft.packageCount = (draft.packageCount ?? 1) * draft.packageSize;
          // The outer pack is not the type of each portion; do not infer a tub.
          delete draft.packageType;
        } else if (
          draft.packageSize !== trailing.quantity.value ||
          draft.packageUnit !== trailing.quantity.unit
        ) {
          conflictingPackageSizes = true;
        }
      }
      draft.packageSize = trailing.quantity.value;
      draft.packageUnit = trailing.quantity.unit;
      const count = draft.packageCount ?? draft.requestedQuantity ?? 1;
      draft.totalAmount = count * trailing.quantity.value;
      if (
        draft.packageCount === undefined &&
        draft.requestedUnit === "unit" &&
        draft.requestedQuantity !== undefined
      ) {
        draft.packageCount = draft.requestedQuantity;
      }
      hasPackaging = true;
    } else {
      draft.requestedQuantity = trailing.quantity.value;
      draft.requestedUnit = trailing.quantity.unit;
      draft.totalAmount = trailing.quantity.value;
      hasMeasurement = trailing.quantity.unit !== "unit";
      hasCount = trailing.quantity.unit === "unit";
    }
    productTokens = productTokens.slice(0, trailing.start);
  }

  productTokens = trimConnectors(productTokens);
  const variants = findVariants(productTokens);
  if (variants.length) {
    draft.variant = [...new Set(variants.map((variant) => variant.value))].join(
      " ",
    );
    const consumed = new Set(
      variants.flatMap((variant) =>
        Array.from(
          { length: variant.length },
          (_, offset) => variant.start + offset,
        ),
      ),
    );
    productTokens = productTokens.filter(
      (token, index) =>
        !consumed.has(index) && !(token === "y" && consumed.has(index + 1)),
    );
    if (["sabor", "variedad", "tipo"].includes(productTokens.at(-1) ?? ""))
      productTokens.pop();
  }
  const explicitBrandCandidate = extractExplicitValue(productTokens, "marca");
  const explicitBrandMatch =
    explicitBrandCandidate === undefined
      ? undefined
      : findBrand(explicitBrandCandidate.valueTokens);
  const explicitBrand =
    explicitBrandCandidate !== undefined && explicitBrandMatch !== undefined
      ? explicitBrandCandidate
      : undefined;
  const brand = findBrand(productTokens);
  let unknownExplicitBrand = false;
  if (explicitBrand !== undefined && explicitBrandMatch !== undefined) {
    draft.brandPreference = explicitBrandMatch.value;
    productTokens = explicitBrand.remainingTokens;
  } else if (brand !== undefined) {
    draft.brandPreference = brand.value;
    if (brand.value !== "Coca-Cola") {
      productTokens = removeBrandTokens(productTokens, brand.value);
    }
  } else if (
    explicitBrandCandidate &&
    isKnownProduct(
      trimConnectors(explicitBrandCandidate.remainingTokens).join(" "),
    )
  ) {
    draft.brandPreference = explicitBrandCandidate.valueTokens.join(" ");
    productTokens = explicitBrandCandidate.remainingTokens;
    unknownExplicitBrand = true;
  }

  const explicitVariant = extractExplicitVariant(productTokens);
  if (explicitVariant !== undefined) {
    draft.variant = [explicitVariant.valueTokens.join(" "), draft.variant]
      .filter(Boolean)
      .join(" ");
    productTokens = explicitVariant.remainingTokens;
  }

  productTokens = trimConnectors(productTokens);
  const unexpectedStructure =
    containsStructuredQuantity(productTokens) ||
    correction.unresolved ||
    productTokens.some(
      (_, index) => parseNumberAt(productTokens, index) !== undefined,
    );
  if (productTokens.length > 0)
    draft.product = normalizeProduct(productTokens.join(" "));

  const knownBareProduct =
    draft.product !== undefined && isKnownProduct(draft.product);
  const incomplete = tokens.at(-1) === "de" || draft.product === undefined;
  const variantValues = variants.map((variant) => variant.value);
  const conflictingVariants = [
    [
      "entera",
      "entero",
      "semidesnatada",
      "semidesnatado",
      "desnatada",
      "desnatado",
    ],
    ["con azúcar", "sin azúcar", "zero"],
  ].some(
    (group) =>
      new Set(variantValues.filter((variant) => group.includes(variant))).size >
      1,
  );
  const uncertainAttributes =
    conflictingVariants ||
    conflictingPackageSizes ||
    unknownExplicitBrand ||
    productTokens.includes("marca") ||
    (draft.packageCount !== undefined && !Number.isInteger(draft.packageCount));
  const evidence = {
    hasProduct: draft.product !== undefined,
    hasExplicitMeasurement: hasMeasurement,
    hasPackaging,
    hasCount,
    incomplete,
    ambiguousFraction,
    knownBareProduct,
    unexpectedStructure,
    uncertainAttributes,
    corrected: correction.corrected,
  };
  const confidence = classifyConfidence(evidence);
  const totalAmount = calculateIntentTotal(draft);
  if (totalAmount !== undefined) draft.totalAmount = totalAmount;
  const [suggestion, runnerUp] =
    !knownBareProduct && draft.product
      ? suggestLocalProductConcepts(draft.product)
      : [];
  const suggestedName =
    suggestion && (!runnerUp || suggestion.score - runnerUp.score >= 0.08)
      ? suggestion.name
      : undefined;

  if (
    draft.product === undefined &&
    leadingNumber === undefined &&
    !draft.variant &&
    !draft.brandPreference &&
    !hasPackaging
  )
    return undefined;
  const reviewReason = correction.unresolved
    ? "La corrección dictada es ambigua; revisa la cantidad y el producto."
    : conflictingPackageSizes
      ? "Se han indicado tamaños de envase incompatibles."
      : conflictingVariants
        ? "Se han indicado variantes incompatibles."
        : uncertainAttributes
          ? "Hay una marca o un formato pendiente de interpretar."
          : unexpectedStructure
            ? "Quedan cantidades o fragmentos sin interpretar."
            : incomplete || ambiguousFraction
              ? "La cantidad o el producto están incompletos."
              : !knownBareProduct
                ? suggestedName
                  ? `Producto fuera del vocabulario local; ¿querías decir ${suggestedName}?`
                  : "Producto fuera del vocabulario local; confirma su nombre."
                : correction.corrected
                  ? "Se ha aplicado la última corrección dictada; revisa el resultado."
                  : undefined;
  return {
    ...draft,
    confidence,
    localConfidence: confidenceDetails(evidence),
    ...(reviewReason ? { needsReview: true, reviewReason } : {}),
  };
}

function containsStructuredQuantity(tokens: readonly string[]): boolean {
  for (let index = 0; index < tokens.length; index += 1) {
    const number = parseNumberAt(tokens, index);
    if (number === undefined) continue;
    let quantityIndex = index + number.consumed;
    if (tokens[quantityIndex] === "de") quantityIndex += 1;
    const quantityWord = tokens[quantityIndex] ?? "";
    if (
      UNIT_ALIASES[quantityWord] !== undefined ||
      CONTAINER_ALIASES[quantityWord] !== undefined ||
      COLLECTIVE_QUANTITIES[quantityWord] !== undefined
    ) {
      return true;
    }
  }
  return false;
}

function startsNewItemAfterSpuriousConnector(
  current: string,
  next: string,
): boolean {
  const currentTokens = tokenize(current);
  if (!hasCompletedPackageBeforeTrailingConnector(currentTokens)) return false;
  const nextTokens = tokenize(next);
  let start = 0;
  if (nextTokens[start] === "y") start += 1;
  if (nextTokens[start] === "de" || nextTokens[start] === "del") start += 1;
  return startsContainerOrCollectivePhrase(nextTokens, start);
}

function hasCompletedPackageBeforeTrailingConnector(
  tokens: readonly string[],
): boolean {
  const last = tokens.at(-1);
  if (last !== "de" && last !== "del") return false;
  const completedDrafts = parseItems(tokens.slice(0, -1).join(" "));
  const completedPackage = completedDrafts.at(-1);
  return (
    completedPackage?.product !== undefined &&
    completedPackage.packageCount !== undefined &&
    completedPackage.packageSize !== undefined &&
    completedPackage.packageUnit !== undefined
  );
}

function isContinuationSegment(segment: string): boolean {
  let tokens = tokenize(segment);
  if (tokens[0] === "y") tokens = tokens.slice(1);
  const first = tokens[0];
  if (["marca", "sabor", "variedad", "tipo"].includes(first ?? "")) return true;
  const brand = findBrand(tokens);
  if (brand?.length === tokens.length) return true;
  if (["no", "mejor", "perdon", "rectifico"].includes(first ?? "")) return true;
  if (first === "de" || first === "del") {
    if (startsContainerOrCollectivePhrase(tokens, 1)) return false;
    return true;
  }
  if (first === "con" || first === "sin") {
    return true;
  }
  return (
    findVariants(tokens).reduce((sum, match) => sum + match.length, 0) ===
    tokens.length
  );
}

function startsContainerOrCollectivePhrase(
  tokens: readonly string[],
  index: number,
): boolean {
  const number = parseNumberAt(tokens, index);
  if (number === undefined) return false;
  const quantityWord = tokens[index + number.consumed] ?? "";
  return (
    CONTAINER_ALIASES[quantityWord] !== undefined ||
    COLLECTIVE_QUANTITIES[quantityWord] !== undefined
  );
}

function parseNestedContainer(
  tokens: readonly string[],
): { count: number; next: number; type: ShoppingPackageType } | undefined {
  const number = parseNumberAt(tokens, 0);
  if (number === undefined) return undefined;
  const containerIndex = number.consumed;
  if (CONTAINER_ALIASES[tokens[containerIndex] ?? ""] === undefined) {
    return undefined;
  }
  const type = CONTAINER_TYPES[tokens[containerIndex] ?? ""];
  if (!type) return undefined;
  const connector = tokens[containerIndex + 1];
  return {
    count: number.value,
    type,
    next:
      connector === "de" || connector === "del"
        ? containerIndex + 2
        : containerIndex + 1,
  };
}

function findTrailingQuantity(
  tokens: readonly string[],
): { start: number; quantity: Quantity; packaging: boolean } | undefined {
  for (let index = 0; index < tokens.length; index += 1) {
    const quantity = parseQuantity(tokens, index, false);
    if (quantity?.next === tokens.length) {
      const packaging = index > 0 && tokens[index - 1] === "de";
      return {
        start: packaging ? index - 1 : index,
        quantity,
        packaging,
      };
    }
  }
  return undefined;
}

function unitAt(
  tokens: readonly string[],
  index: number,
): ShoppingIntentUnit | undefined {
  return UNIT_ALIASES[tokens[index] ?? ""];
}

function trimConnectors(tokens: readonly string[]): string[] {
  let start = 0;
  let end = tokens.length;
  while (tokens[start] === "de" || tokens[start] === "del") start += 1;
  while (tokens[end - 1] === "de" || tokens[end - 1] === "del") end -= 1;
  return tokens.slice(start, end);
}

function normalizeProduct(product: string): string {
  const irregular: Readonly<Record<string, string>> = {
    huevos: "huevo",
    leches: "leche",
    yogures: "yogur",
  };
  const words = product.split(" ");
  const first = words[0];
  if (first !== undefined && irregular[first] !== undefined)
    words[0] = irregular[first];
  return words.join(" ");
}

function removeBrandTokens(tokens: readonly string[], brand: string): string[] {
  const normalizedBrand = normalize(brand).replace("-", " ");
  const direct = removeSequence(tokens, normalizedBrand);
  if (direct.length !== tokens.length) return direct;
  if (brand === "Pascual") return removeSequence(tokens, "leche pascual");
  return direct;
}

interface ExplicitValue {
  remainingTokens: string[];
  valueTokens: string[];
}

function extractExplicitValue(
  tokens: readonly string[],
  marker: string,
): ExplicitValue | undefined {
  const markerIndex = tokens.indexOf(marker);
  if (markerIndex < 0 || markerIndex === tokens.length - 1) return undefined;
  let start = markerIndex;
  if (tokens[start - 1] === "la") start -= 1;
  if (tokens[start - 1] === "de") start -= 1;
  return {
    remainingTokens: [...tokens.slice(0, start)],
    valueTokens: [...tokens.slice(markerIndex + 1)],
  };
}

function extractExplicitVariant(
  tokens: readonly string[],
): ExplicitValue | undefined {
  for (const marker of ["sabor", "variedad", "tipo"] as const) {
    const extracted = extractExplicitValue(tokens, marker);
    if (extracted !== undefined) return extracted;
  }
  return undefined;
}
