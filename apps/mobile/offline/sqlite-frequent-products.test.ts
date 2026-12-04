import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupDetail, ShoppingIntent } from "../features/groups/types";
import { SQLiteShoppingStore } from "./sqlite-shopping-store";
import type { ShoppingOperation } from "./types";

const state = vi.hoisted(() => ({ database: null as DatabaseSync | null }));

// Run the production SQL against SQLite, with Expo's asynchronous API shape.
vi.mock("expo-sqlite", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  return {
    openDatabaseAsync: () => {
      const database = (state.database ??= new DatabaseSync(":memory:"));
      const adapter = {
        execAsync: (sql: string) => {
          database.exec(sql);
          return Promise.resolve();
        },
        runAsync: (sql: string, ...args: SQLInputValue[]) =>
          Promise.resolve(database.prepare(sql).run(...args)),
        getFirstAsync: (sql: string, ...args: SQLInputValue[]) =>
          Promise.resolve(database.prepare(sql).get(...args) ?? null),
        getAllAsync: (sql: string, ...args: SQLInputValue[]) =>
          Promise.resolve(database.prepare(sql).all(...args)),
        withExclusiveTransactionAsync: async (
          callback: (transaction: object) => Promise<void>,
        ) => {
          database.exec("begin");
          try {
            await callback(adapter);
            database.exec("commit");
          } catch (error) {
            database.exec("rollback");
            throw error;
          }
        },
      };
      return Promise.resolve(adapter);
    },
  };
});

const NOW = "2026-12-04T12:00:00.000Z";

function intent(id: string): ShoppingIntent {
  return {
    id,
    shopping_list_id: "list",
    normalized_name: "leche",
    raw_text: "leche",
    requested_quantity: 1,
    requested_unit: null,
    package_count: null,
    package_size: null,
    package_unit: null,
    package_type: null,
    total_amount: null,
    brand_preference: null,
    variant: null,
    product_concept_id: null,
    concept_resolution_method: null,
    concept_resolution_score: null,
    checked: false,
    created_by: null,
    created_at: NOW,
    updated_at: NOW,
  };
}

function detail(
  intents: readonly ShoppingIntent[],
  groupId = "group",
): GroupDetail {
  return {
    group: {
      id: groupId,
      name: "Casa",
      created_by: null,
      created_at: NOW,
      updated_at: NOW,
    },
    lists: [
      {
        id: "list",
        group_id: groupId,
        name: "Compra",
        postal_code: "28001",
        created_by: null,
        created_at: NOW,
        updated_at: NOW,
      },
    ],
    intents,
    members: [],
  };
}

describe("persistent frequent products", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => {
    state.database?.close();
    state.database = null;
    vi.useRealTimers();
  });

  it("counts additions once across refetches, edits, deletions and restarts", async () => {
    const store = new SQLiteShoppingStore();
    await store.replaceWithServerSnapshot(detail([intent("first")]));
    await store.replaceWithServerSnapshot(
      detail([{ ...intent("first"), requested_quantity: 10 }]),
    );
    expect((await store.getGroupDetail("group"))?.frequentProducts).toEqual([]);
    await store.replaceWithServerSnapshot(detail([]));
    await store.replaceWithServerSnapshot(detail([intent("second")]));
    expect((await store.getGroupDetail("group"))?.frequentProducts).toEqual([
      { normalizedName: "leche", variant: null, brandPreference: null },
    ]);
    await store.replaceWithServerSnapshot(detail([]));
    const reopened = new SQLiteShoppingStore();
    expect(
      (await reopened.getGroupDetail("group"))?.frequentProducts,
    ).toHaveLength(1);
  });

  it("does not count the server acknowledgement as another addition", async () => {
    const store = new SQLiteShoppingStore();
    await store.replaceWithServerSnapshot(detail([]));
    const operation: ShoppingOperation = {
      kind: "add_intent",
      operationId: "operation",
      groupId: "group",
      shoppingListId: "list",
      localIntent: intent("local:operation"),
      createdAt: NOW,
    };
    await store.enqueue(operation);
    await store.enqueue(operation);
    await store.acknowledge(operation, intent("server"));
    await store.replaceWithServerSnapshot(detail([intent("server")]));
    expect((await store.getGroupDetail("group"))?.frequentProducts).toEqual([]);
    expect(
      state.database
        ?.prepare("select count(*) as count from shopping_product_additions")
        .get(),
    ).toMatchObject({ count: 1 });
    await store.replaceWithServerSnapshot(
      detail([intent("server"), intent("another")]),
    );
    expect(
      (await store.getGroupDetail("group"))?.frequentProducts,
    ).toHaveLength(1);
  });

  it("keeps history after deleting a list and clears it on logout", async () => {
    const store = new SQLiteShoppingStore();
    await store.replaceWithServerSnapshot(
      detail([intent("first"), intent("second")]),
    );
    const operation: ShoppingOperation = {
      kind: "delete_list",
      operationId: "delete",
      groupId: "group",
      shoppingListId: "list",
      createdAt: NOW,
    };
    await store.enqueue(operation);
    expect(
      (await store.getGroupDetail("group"))?.frequentProducts,
    ).toHaveLength(1);
    await store.acknowledge(operation);
    await store.clearSyncedCache();
    expect(
      state.database
        ?.prepare("select count(*) as count from shopping_product_additions")
        .get(),
    ).toMatchObject({ count: 0 });
  });

  it("separates groups and excludes additions outside the 90 day window", async () => {
    const store = new SQLiteShoppingStore();
    await store.replaceWithServerSnapshot(
      detail([intent("first"), intent("second")]),
    );
    await store.replaceWithServerSnapshot({
      ...detail([], "other"),
      lists: [],
    });
    expect((await store.getGroupDetail("other"))?.frequentProducts).toEqual([]);
    vi.setSystemTime(new Date("2027-03-05T12:00:00Z"));
    expect((await store.getGroupDetail("group"))?.frequentProducts).toEqual([]);
  });

  it("seeds existing cached items when upgrading the local database", async () => {
    const store = new SQLiteShoppingStore();
    await store.replaceWithServerSnapshot(
      detail([intent("first"), intent("second")]),
    );
    state.database?.exec(
      "drop table shopping_product_additions; pragma user_version = 1",
    );
    const upgraded = new SQLiteShoppingStore();
    await upgraded.initialize();
    expect(
      (await upgraded.getGroupDetail("group"))?.frequentProducts,
    ).toHaveLength(1);
  });
});
