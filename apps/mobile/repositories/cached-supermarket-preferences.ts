import { queryClient } from "../lib/query-client";
import { throwIfAborted } from "../lib/abort";
import { supermarketKeys } from "../features/supermarkets/query-keys";
import { listSupermarketsForShoppingList } from "./supermarket-preferences-repository";

export function supermarketQueryOptions(shoppingListId: string) {
  return {
    queryKey: supermarketKeys.list(shoppingListId),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      listSupermarketsForShoppingList(shoppingListId, signal),
    staleTime: 60_000,
  };
}

export async function getCachedSupermarketsForShoppingList(
  shoppingListId: string,
  signal?: AbortSignal,
) {
  throwIfAborted(signal);
  // Use the same query as settings/search/comparison, including in-flight
  // deduplication and preference invalidation. A caller doesn't own this shared request.
  const result = await queryClient.fetchQuery(
    supermarketQueryOptions(shoppingListId),
  );
  throwIfAborted(signal);
  return result;
}
