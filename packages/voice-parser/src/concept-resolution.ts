import { PRODUCT_CONCEPT_VOCABULARY } from "./product-vocabulary.generated.ts";
import { normalize } from "./text.ts";

export interface LocalConceptCandidate {
  name: string;
  alias: string;
  score: number;
  method: "EXACT_ALIAS" | "TEXT_SIMILARITY";
}

const concepts = PRODUCT_CONCEPT_VOCABULARY.map((concept) => ({
  name: concept.name,
  aliases: [...new Set([concept.name, ...concept.aliases])].map(normalize),
  excludedTerms: concept.excludedTerms.map(normalize),
}));

export function suggestLocalProductConcepts(
  query: string,
): LocalConceptCandidate[] {
  const value = normalize(query)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!value || value.length > 160) return [];
  return concepts
    .flatMap((concept): LocalConceptCandidate[] => {
      if (
        concept.excludedTerms.some((term) => ` ${value} `.includes(` ${term} `))
      )
        return [];
      let best: LocalConceptCandidate | undefined;
      for (const alias of concept.aliases) {
        // Fuzzy matching proposes candidates only. It never changes the user's words.
        if (Math.abs(value.length - alias.length) > 3) continue;
        const score =
          value === alias
            ? 1
            : 1 -
              editDistance(value, alias) / Math.max(value.length, alias.length);
        if (score >= 0.8 && (!best || score > best.score)) {
          best = {
            name: concept.name,
            alias,
            score,
            method: score === 1 ? "EXACT_ALIAS" : "TEXT_SIMILARITY",
          };
        }
      }
      return best ? [best] : [];
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, 3);
}

export function resolveLocalProductConcept(
  query: string,
): LocalConceptCandidate | undefined {
  const [best, second] = suggestLocalProductConcepts(query);
  return best?.method === "EXACT_ALIAS" &&
    (!second || best.score - second.score >= 0.08)
    ? best
    : undefined;
}

function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        current[column - 1]! + 1,
        previous[column]! + 1,
        previous[column - 1]! + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[right.length]!;
}
