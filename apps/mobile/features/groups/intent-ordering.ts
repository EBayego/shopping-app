import type { ShoppingIntent } from "./types";

/** Use creation time so edits, quantity changes and links keep their position. */
export function newestIntentsFirst<
  T extends Pick<ShoppingIntent, "created_at">,
>(intents: readonly T[]): T[] {
  return intents
    .map((intent, index) => ({ intent, index }))
    .sort(
      (a, b) =>
        Date.parse(b.intent.created_at) - Date.parse(a.intent.created_at) ||
        b.index - a.index,
    )
    .map(({ intent }) => intent);
}
