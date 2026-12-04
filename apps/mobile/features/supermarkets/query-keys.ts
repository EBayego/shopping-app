export const supermarketKeys = {
  root: ["supermarkets"] as const,
  list: (shoppingListId: string) =>
    ["supermarkets", "list", shoppingListId] as const,
};
