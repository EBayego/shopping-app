import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../lib/query-client";
import { getCachedSupermarketsForShoppingList } from "./cached-supermarket-preferences";
import { listSupermarketsForShoppingList } from "./supermarket-preferences-repository";
import { supermarketKeys } from "../features/supermarkets/query-keys";

vi.mock("./supermarket-preferences-repository", () => ({
  listSupermarketsForShoppingList: vi.fn(),
}));

describe("shared supermarket preferences", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(listSupermarketsForShoppingList).mockResolvedValue([]);
  });
  afterEach(() => queryClient.clear());

  it("deduplicates parallel consumers and reuses the result for later searches", async () => {
    await Promise.all([
      getCachedSupermarketsForShoppingList("list"),
      getCachedSupermarketsForShoppingList("list"),
    ]);
    await getCachedSupermarketsForShoppingList("list");
    expect(listSupermarketsForShoppingList).toHaveBeenCalledOnce();
    await queryClient.invalidateQueries({
      queryKey: supermarketKeys.list("list"),
    });
    await getCachedSupermarketsForShoppingList("list");
    expect(listSupermarketsForShoppingList).toHaveBeenCalledTimes(2);
  });

  it("keeps different lists separate and rejects an aborted consumer", async () => {
    await getCachedSupermarketsForShoppingList("list");
    await getCachedSupermarketsForShoppingList("other-list");
    expect(listSupermarketsForShoppingList).toHaveBeenCalledTimes(2);
    const controller = new AbortController();
    controller.abort();
    await expect(
      getCachedSupermarketsForShoppingList("list", controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
