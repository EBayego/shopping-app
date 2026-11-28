import { UNIT_ALIASES } from "./lexicon.ts";
import { parseNumberAt } from "./numbers.ts";
import type { ShoppingIntentUnit } from "./types.ts";

export interface Quantity {
  value: number;
  unit: ShoppingIntentUnit;
  next: number;
  fraction: boolean;
}

// The same production is used before/after the product and inside containers.
export function parseQuantity(
  tokens: readonly string[],
  index: number,
  allowImplicitUnits = false,
): Quantity | undefined {
  const number = parseNumberAt(tokens, index);
  if (!number) return undefined;
  let next = index + number.consumed;
  if (tokens[next] === "de" && UNIT_ALIASES[tokens[next + 1] ?? ""]) next += 1;
  const unit = UNIT_ALIASES[tokens[next] ?? ""];
  if (!unit)
    return allowImplicitUnits ? { ...number, unit: "unit", next } : undefined;
  next += 1;
  let value = number.value;
  if (tokens[next] === "y") {
    const fraction = parseNumberAt(tokens, next + 1);
    if (fraction?.fraction) {
      value += fraction.value;
      next += 1 + fraction.consumed;
    }
  }
  return { value, unit, next, fraction: number.fraction };
}
