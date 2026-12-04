import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { setSupermarketEnabledForShoppingList } from "../../repositories/supermarket-preferences-repository";
import { supermarketQueryOptions } from "../../repositories/cached-supermarket-preferences";
import { supermarketKeys } from "./query-keys";

export { supermarketKeys } from "./query-keys";

export function useSupermarketsQuery(shoppingListId: string | null) {
  return useQuery({
    ...supermarketQueryOptions(shoppingListId ?? "missing"),
    enabled: shoppingListId !== null,
  });
}

export function useSetSupermarketEnabledMutation(
  shoppingListId: string | null,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      retailerId,
      enabled,
    }: {
      retailerId: string;
      enabled: boolean;
    }) => {
      if (shoppingListId === null) {
        throw new Error("A shopping list is required to update supermarkets");
      }
      return setSupermarketEnabledForShoppingList({
        shoppingListId,
        retailerId,
        enabled,
      });
    },
    onSuccess: async () => {
      if (shoppingListId === null) return;
      await queryClient.invalidateQueries({
        queryKey: supermarketKeys.list(shoppingListId),
      });
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["product-search", shoppingListId],
        }),
        queryClient.invalidateQueries({
          queryKey: ["basket-comparison", shoppingListId],
        }),
      ]);
    },
  });
}
