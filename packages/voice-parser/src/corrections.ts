import { CONTAINER_ALIASES } from "./lexicon.ts";
import { parseNumberAt } from "./numbers.ts";
import { parseQuantity } from "./quantity.ts";

export function applySpokenCorrection(tokens: readonly string[]): {
  tokens: string[];
  corrected: boolean;
  unresolved: boolean;
} {
  let current = [...tokens];
  let corrected = false;
  let unresolved = false;
  for (let index = 1; index < current.length; index += 1) {
    if (!["no", "mejor", "perdon", "rectifico"].includes(current[index] ?? ""))
      continue;
    let start = index;
    while (
      ["no", "mejor", "perdon", "rectifico"].includes(current[start] ?? "")
    )
      start += 1;
    const before = current.slice(0, index);
    const nextMarker = current.findIndex(
      (token, position) =>
        position > start &&
        ["no", "mejor", "perdon", "rectifico"].includes(token),
    );
    const after = current.slice(
      start,
      nextMarker >= 0 ? nextMarker : undefined,
    );
    const rest = nextMarker >= 0 ? current.slice(nextMarker) : [];
    const replacement = parseNumberAt(after, 0);
    const original = parseNumberAt(before, 0);
    const originalQuantity = parseQuantity(before, 0);
    if (
      replacement &&
      original &&
      replacement.consumed === after.length &&
      // A single quantity can be corrected safely; two package dimensions cannot.
      !before
        .slice(originalQuantity?.next ?? original.consumed)
        .some((_, offset, rest) => parseNumberAt(rest, offset))
    ) {
      current = [...after, ...before.slice(original.consumed), ...rest];
      corrected = true;
      index = 0;
    } else if (
      replacement &&
      after.length > replacement.consumed &&
      (parseQuantity(after, 0) !== undefined ||
        CONTAINER_ALIASES[after[replacement.consumed] ?? ""] !== undefined)
    ) {
      current = [...after, ...rest];
      corrected = true;
      index = 0;
    } else {
      unresolved = true;
      break;
    }
  }
  return { tokens: current, corrected, unresolved };
}
