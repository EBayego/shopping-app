import {
  COLLECTIVE_QUANTITIES,
  CONTAINER_ALIASES,
  isAttributeContinuation,
  PRODUCT_START_WORDS,
  UNIT_ALIASES,
} from "./lexicon.ts";
import { isNumberStart, parseNumberAt } from "./numbers.ts";
import { isSpeechFiller } from "./speech-noise.ts";
import { normalize } from "./text.ts";

export function splitTranscript(rawText: string): string[] {
  const punctuationSafe = replaceSpokenSeparators(rawText);
  const ranges: { start: number; end: number }[] = [];
  let start = 0;
  const append = (end: number): void => {
    const text = punctuationSafe.slice(start, end).trim();
    if (!text) return;
    const previous = ranges.at(-1);
    if (
      previous &&
      (/^(?:no|mejor|perdon|rectifico)\b/.test(normalize(text)) ||
        /\b(?:no|mejor|perdon|rectifico)$/.test(
          normalize(punctuationSafe.slice(previous.start, previous.end).trim()),
        ))
    ) {
      previous.end = end;
    } else ranges.push({ start, end });
  };
  for (const separator of punctuationSafe.matchAll(
    /[|;:!?]+|(?<!\d)[,.]+|[,.]+(?!\d)/g,
  )) {
    append(separator.index);
    start = separator.index + separator[0].length;
  }
  append(punctuationSafe.length);
  const initial = ranges.map((range) =>
    punctuationSafe.slice(range.start, range.end).trim(),
  );
  return initial
    .flatMap(splitConjunction)
    .flatMap(splitImplicitQuantityStarts)
    .flatMap(splitAdjacentStaples);
}

function splitConjunction(part: string): string[] {
  const words = part.split(/\s+/);
  const normalizedWords = words.map((word) => normalize(word));
  const insideNumbers = numberInteriors(normalizedWords);
  const boundaries: number[] = [];
  const head = normalizedWords.find((word) => PRODUCT_START_WORDS.has(word));
  for (let index = 1; index < words.length - 1; index += 1) {
    if (normalizedWords[index] !== "y") continue;
    if (insideNumbers.has(index)) continue;
    const rightIndex = nextMeaningfulIndex(normalizedWords, index + 1);
    const rightFirst = normalizedWords[rightIndex] ?? "";
    const leftIndex = previousMeaningfulIndex(normalizedWords, index - 1);
    const leftLast = normalizedWords[leftIndex] ?? "";
    if (
      (rightFirst === "medio" ||
        rightFirst === "media" ||
        rightFirst === "cuarto") &&
      UNIT_ALIASES[leftLast] !== undefined
    ) {
      continue;
    }
    if (["sin", "con", "al", "en"].includes(rightFirst)) continue;
    if (!isNumberStart(rightFirst) && !PRODUCT_START_WORDS.has(rightFirst)) {
      const nextBoundary = normalizedWords.indexOf("y", index + 1);
      if (
        isAttributeContinuation(
          head ?? "",
          normalizedWords.slice(
            rightIndex,
            nextBoundary >= 0 ? nextBoundary : undefined,
          ),
        )
      )
        continue;
    }
    // Explicit conjunctions can introduce unknown products too.
    boundaries.push(index);
  }
  if (!boundaries.length) return [part];
  const parts: string[] = [];
  let start = 0;
  for (const boundary of boundaries) {
    parts.push(words.slice(start, boundary).join(" "));
    start = boundary + 1;
  }
  parts.push(words.slice(start).join(" "));
  return parts;
}

function splitAdjacentStaples(part: string): string[] {
  const words = part.trim().split(/\s+/);
  if (words.length < 2) return [part];
  const normalizedWords = words.map(normalize);
  const firstMeaningful = nextMeaningfulIndex(normalizedWords, 0);
  if (!PRODUCT_START_WORDS.has(normalizedWords[firstMeaningful] ?? "")) {
    return [part];
  }
  const parts: string[] = [];
  let start = 0;
  for (let index = firstMeaningful + 1; index < words.length; index += 1) {
    const current = normalizedWords[index] ?? "";
    const previous =
      normalizedWords[previousMeaningfulIndex(normalizedWords, index - 1)];
    if (
      PRODUCT_START_WORDS.has(current) &&
      previous !== "de" &&
      previous !== "del" &&
      previous !== "con" &&
      previous !== "sin"
    ) {
      parts.push(words.slice(start, index).join(" "));
      start = index;
    }
  }
  parts.push(words.slice(start).join(" "));
  return parts;
}

function splitImplicitQuantityStarts(part: string): string[] {
  const words = part.trim().split(/\s+/);
  const normalizedWords = words.map(normalize);
  const insideNumbers = numberInteriors(normalizedWords);
  const parts: string[] = [];
  let start = 0;
  const correctionIndex = normalizedWords.findIndex((word) =>
    ["no", "mejor", "perdon", "rectifico"].includes(word),
  );
  for (let index = 1; index < words.length; index += 1) {
    if (correctionIndex >= 0 && index > correctionIndex) continue;
    const previousIndex = previousMeaningfulIndex(normalizedWords, index - 1);
    const previous = normalizedWords[previousIndex];
    if (previous === undefined) continue;
    if (previous === "de" || previous === "del") {
      if (
        startsContainerItem(normalizedWords, index) &&
        endsWithExplicitMeasurement(normalizedWords, previousIndex)
      ) {
        parts.push(words.slice(start, previousIndex).join(" "));
        start = previousIndex;
      }
      continue;
    }
    if (previous === "coma" || previous === "punto") {
      continue;
    }
    if (insideNumbers.has(index)) continue;
    if (!startsQuantifiedItem(normalizedWords, index)) continue;
    parts.push(words.slice(start, index).join(" "));
    start = index;
  }
  parts.push(words.slice(start).join(" "));
  return parts;
}

function startsContainerItem(words: readonly string[], index: number): boolean {
  const number = parseNumberAt(words, index);
  if (number === undefined) return false;
  const quantityWord = words[index + number.consumed] ?? "";
  return (
    CONTAINER_ALIASES[quantityWord] !== undefined ||
    COLLECTIVE_QUANTITIES[quantityWord] !== undefined
  );
}

function endsWithExplicitMeasurement(
  words: readonly string[],
  end: number,
): boolean {
  for (let index = 0; index < end; index += 1) {
    const number = parseNumberAt(words, index);
    if (number === undefined) continue;
    let unitIndex = index + number.consumed;
    if (words[unitIndex] === "de") unitIndex += 1;
    if (
      UNIT_ALIASES[words[unitIndex] ?? ""] !== undefined &&
      unitIndex + 1 === end
    ) {
      return true;
    }
  }
  return false;
}

function startsQuantifiedItem(
  words: readonly string[],
  index: number,
): boolean {
  const number = parseNumberAt(words, index);
  if (number === undefined) return false;
  let cursor = index + number.consumed;

  if (
    words[cursor] === "de" &&
    UNIT_ALIASES[words[cursor + 1] ?? ""] !== undefined
  ) {
    cursor += 1;
  }

  const quantityWord = words[cursor] ?? "";
  if (
    UNIT_ALIASES[quantityWord] !== undefined ||
    CONTAINER_ALIASES[quantityWord] !== undefined ||
    COLLECTIVE_QUANTITIES[quantityWord] !== undefined
  ) {
    cursor += 1;
    if (words[cursor] === "de" || words[cursor] === "del") cursor += 1;
    return cursor < words.length;
  }

  return PRODUCT_START_WORDS.has(quantityWord);
}

function nextMeaningfulIndex(words: readonly string[], start: number): number {
  let index = start;
  while (index < words.length && isBoundaryNoise(words[index] ?? "")) {
    index += 1;
  }
  return index;
}

function previousMeaningfulIndex(
  words: readonly string[],
  start: number,
): number {
  let index = start;
  while (index >= 0 && isBoundaryNoise(words[index] ?? "")) index -= 1;
  return index;
}

function isBoundaryNoise(token: string): boolean {
  return isSpeechFiller(token) || SPEECH_PREAMBLE.has(token);
}

function numberInteriors(words: readonly string[]): Set<number> {
  const interior = new Set<number>();
  for (let index = 0; index < words.length; index += 1) {
    const number = parseNumberAt(words, index);
    if (number) {
      for (let offset = 1; offset < number.consumed; offset += 1)
        interior.add(index + offset);
      index += number.consumed - 1;
    }
  }
  return interior;
}

const SPEECH_PREAMBLE = new Set([
  "agrega",
  "anade",
  "anademe",
  "anadir",
  "apunta",
  "apuntame",
  "bueno",
  "compra",
  "comprame",
  "comprar",
  "dame",
  "favor",
  "gustaria",
  "luego",
  "me",
  "necesito",
  "pon",
  "por",
  "quiero",
  "tambien",
  "y",
]);

function replaceSpokenSeparators(text: string): string {
  const normalizedWords = text.trim().split(/\s+/).map(normalize);
  const insideNumbers = numberInteriors(normalizedWords);
  const positions = [...text.matchAll(/\S+/g)].map((match) => match.index);
  let wordIndex = 0;
  return text.replace(
    /\b(?:coma|punto|pausa)\b/gi,
    (separator, offset: number) => {
      while ((positions[wordIndex] ?? Infinity) < offset) wordIndex += 1;
      return separator.toLocaleLowerCase("es") !== "pausa" &&
        insideNumbers.has(wordIndex)
        ? separator
        : "|";
    },
  );
}
