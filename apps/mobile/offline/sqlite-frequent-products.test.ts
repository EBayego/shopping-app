import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupDetail, ShoppingIntent } from "../features/groups/types";
import { SQLiteShoppingStore } from "./sqlite-shopping-store";
import type { ShoppingOperation } from "./types";
import { applyOperationLocally } from "./operations";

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
    expect(
      (await store.getGroupDetail("group"))?.frequentProducts,
    ).toHaveLength(1);
    expect(
      state.database
        ?.prepare("select count(*) as count from shopping_product_additions")
        .get(),
    ).toMatchObject({ count: 1 });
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
    expect(
      (await store.getGroupDetail("group"))?.frequentProducts,
    ).toHaveLength(1);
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

  it("separates groups and preserves frequent products after more than 90 days", async () => {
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
    expect(
      (await store.getGroupDetail("group"))?.frequentProducts,
    ).toHaveLength(1);
  });

  it("bootstraps the first three additions and switches to repeated products from the fourth", async () => {
    const store = new SQLiteShoppingStore();
    const additions = ["pan", "leche", "huevos"].map((name, index) => ({
      ...intent(`initial-${index}`),
      normalized_name: name,
      raw_text: name,
    }));
    for (let count = 1; count <= 3; count += 1) {
      await store.replaceWithServerSnapshot(detail(additions.slice(0, count)));
      expect(
        (await store.getGroupDetail("group"))?.frequentProducts,
      ).toHaveLength(count);
    }
    // Removing basket contents must not reset the initial learning phase.
    await store.replaceWithServerSnapshot(detail([]));
    await store.replaceWithServerSnapshot(
      detail([{ ...intent("fourth"), normalized_name: "arroz" }]),
    );
    expect((await store.getGroupDetail("group"))?.frequentProducts).toEqual([]);
    await store.replaceWithServerSnapshot(detail([intent("fifth")]));
    expect((await store.getGroupDetail("group"))?.frequentProducts).toEqual([
      { normalizedName: "leche", variant: null, brandPreference: null },
    ]);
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

  it("updates one intent without rewriting other articles, lists or members", async () => {
    const store = new SQLiteShoppingStore();
    await store.replaceWithServerSnapshot(
      detail([intent("first"), intent("second")]),
    );
    state.database!.exec(`
      create table writes (entity text);
      create trigger intent_update after update on cached_shopping_intents begin insert into writes values ('intent'); end;
      create trigger intent_delete after delete on cached_shopping_intents begin insert into writes values ('delete'); end;
      create trigger list_delete after delete on cached_lists begin insert into writes values ('list'); end;
      create trigger member_delete after delete on cached_group_members begin insert into writes values ('member'); end;
    `);
    await store.enqueue({
      kind: "change_quantity",
      intentId: "first",
      direction: "increment",
      operationId: "quantity",
      groupId: "group",
      createdAt: NOW,
    });
    expect(state.database!.prepare("select entity from writes").all()).toEqual([
      { entity: "intent" },
    ]);
    const cached = await store.getGroupDetail("group");
    expect(cached?.intents.map((item) => item.requested_quantity)).toEqual([
      2, 1,
    ]);
    expect((await store.getSyncStatus()).pendingCount).toBe(1);
  });

  it("keeps every operation projection consistent with domain replay", async () => {
    const store = new SQLiteShoppingStore();
    const fixture = detail([intent("first"), intent("second")]);
    await store.replaceWithServerSnapshot(fixture);
    const operations: ShoppingOperation[] = [
      {
        kind: "add_intent",
        localIntent: intent("local:new"),
        shoppingListId: "list",
        operationId: "add",
        groupId: "group",
        createdAt: NOW,
      },
      {
        kind: "edit_intent",
        intentId: "first",
        input: {
          rawText: "arroz",
          normalizedName: "arroz",
          requestedQuantity: 3,
          requestedUnit: "kg",
          packageCount: null,
          packageSize: null,
          packageUnit: null,
          totalAmount: 3,
          variant: null,
          brandPreference: null,
        },
        operationId: "edit",
        groupId: "group",
        createdAt: NOW,
      },
      {
        kind: "set_checked",
        intentId: "second",
        checked: true,
        operationId: "check",
        groupId: "group",
        createdAt: NOW,
      },
      {
        kind: "update_postal_code",
        shoppingListId: "list",
        postalCode: "50009",
        operationId: "postal",
        groupId: "group",
        createdAt: NOW,
      },
      {
        kind: "delete_intent",
        intentId: "second",
        operationId: "remove",
        groupId: "group",
        createdAt: NOW,
      },
      {
        kind: "delete_list",
        shoppingListId: "list",
        operationId: "remove-list",
        groupId: "group",
        createdAt: NOW,
      },
    ];
    let expected = fixture;
    for (const operation of operations) {
      expected = applyOperationLocally(expected, operation);
      await store.enqueue(operation);
      expect(await store.getGroupDetail("group")).toMatchObject({
        lists: expected.lists,
        intents: expected.intents,
      });
    }
    expect((await store.getSyncStatus()).pendingCount).toBe(operations.length);
  });

  it("scopes startup reads and group summaries to their account and removes revoked groups", async () => {
    const store = new SQLiteShoppingStore();
    await store.replaceWithServerSnapshot({
      ...detail([intent("first")]),
      members: [
        {
          group_id: "group",
          profile_id: "user",
          role: "owner",
          added_by: null,
          created_at: NOW,
          displayName: null,
        },
      ],
    });
    expect(await store.hasCachedGroup("group", "user")).toBe(true);
    expect(await store.getGroupDetail("group", "other-user")).toBeNull();
    expect(await store.listCachedGroups("other-user")).toEqual([]);
    await store.replaceGroupSummaries("user", [
      { id: "group", name: "Casa", createdAt: NOW },
    ]);
    expect(await store.listCachedGroups("user")).toHaveLength(1);
    await store.replaceGroupSummaries("user", []);
    expect(await store.listCachedGroups("user")).toEqual([]);
    expect(await store.getGroupDetail("group")).toBeNull();
  });

  it("does not persist a cancelled snapshot", async () => {
    const store = new SQLiteShoppingStore();
    const controller = new AbortController();
    controller.abort();
    await expect(
      store.replaceWithServerSnapshot(
        detail([intent("first")]),
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(await store.getGroupDetail("group")).toBeNull();
  });

  it("replays edits over a snapshot requested before those edits were made", async () => {
    const store = new SQLiteShoppingStore();
    const snapshot = detail([intent("first")]);
    await store.replaceWithServerSnapshot(snapshot);
    await store.enqueue({
      kind: "change_quantity",
      intentId: "first",
      direction: "increment",
      operationId: "during-fetch",
      groupId: "group",
      createdAt: NOW,
    });
    await store.replaceWithServerSnapshot(snapshot);
    expect(
      (await store.getGroupDetail("group"))?.intents[0]?.requested_quantity,
    ).toBe(2);
    expect((await store.getSyncStatus()).pendingCount).toBe(1);
  });
});
