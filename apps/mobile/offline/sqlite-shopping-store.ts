import * as SQLite from "expo-sqlite";

import type {
  GroupDetail,
  GroupSummary,
  ShoppingIntent,
} from "../features/groups/types";
import {
  rankFrequentProducts,
  FREQUENT_PRODUCT_WINDOW_DAYS,
  type ProductAddition,
} from "../features/groups/frequent-products";
import { applyOperationLocally, remapIntentId } from "./operations";
import type {
  LocalShoppingStore,
  LocalSyncStatus,
  PendingOperationRecord,
  ShoppingOperation,
} from "./types";
import { throwIfAborted } from "../lib/abort";

const DATABASE_NAME = "shopping-offline.db";

type Database = SQLite.SQLiteDatabase;
type JsonRow = { data: string };
type PendingRow = {
  sequence: number;
  payload: string;
  status: "pending" | "conflict";
  attempts: number;
  last_error: string | null;
};

export class SQLiteShoppingStore implements LocalShoppingStore {
  private databasePromise: Promise<Database> | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  async initialize(): Promise<void> {
    await this.database();
  }

  async clearSyncedCache(): Promise<void> {
    await this.withExclusiveTransaction(async (transaction) => {
      const pending = await transaction.getFirstAsync<{ count: number }>(
        "select count(*) as count from pending_operations",
      );
      if ((pending?.count ?? 0) > 0) {
        throw new Error(
          "Hay cambios locales pendientes. Sincronízalos antes de cerrar sesión para conservarlos.",
        );
      }
      await transaction.runAsync("delete from cached_shopping_intents");
      await transaction.runAsync("delete from cached_lists");
      await transaction.runAsync("delete from cached_group_members");
      await transaction.runAsync("delete from cached_groups");
      await transaction.runAsync("delete from cached_group_summaries");
      await transaction.runAsync("delete from shopping_product_additions");
      await transaction.runAsync("delete from sync_metadata");
    });
  }

  async hasCachedGroup(groupId: string, profileId: string): Promise<boolean> {
    const row = await (
      await this.database()
    ).getFirstAsync<{ id: string }>(
      "select g.id from cached_groups g join cached_group_members m on m.group_id = g.id where g.id = ? and m.profile_id = ?",
      groupId,
      profileId,
    );
    return row !== null;
  }

  async getGroupDetail(
    groupId: string,
    profileId?: string,
  ): Promise<GroupDetail | null> {
    if (profileId && !(await this.hasCachedGroup(groupId, profileId)))
      return null;
    return readGroupDetail(await this.database(), groupId);
  }

  async listCachedGroups(profileId?: string): Promise<readonly GroupSummary[]> {
    const database = await this.database();
    if (profileId) {
      const saved = await database.getFirstAsync<{ value: string }>(
        "select value from sync_metadata where key = ?",
        `groups_loaded:${profileId}`,
      );
      if (saved) {
        const rows = await database.getAllAsync<{
          id: string;
          name: string;
          created_at: string;
        }>(
          "select id,name,created_at from cached_group_summaries where profile_id = ? order by created_at desc",
          profileId,
        );
        return rows.map((row) => ({
          id: row.id,
          name: row.name,
          createdAt: row.created_at,
        }));
      }
      const rows = await database.getAllAsync<JsonRow>(
        "select g.data from cached_groups g join cached_group_members m on m.group_id = g.id where m.profile_id = ? order by g.created_at desc",
        profileId,
      );
      return rows.map(({ data }) => {
        const group = parseJson<GroupDetail["group"]>(data);
        return { id: group.id, name: group.name, createdAt: group.created_at };
      });
    }
    const rows = await database.getAllAsync<JsonRow>(
      "select data from cached_groups order by created_at desc",
    );
    return rows.map(({ data }) => {
      const group = parseJson<GroupDetail["group"]>(data);
      return { id: group.id, name: group.name, createdAt: group.created_at };
    });
  }

  async replaceGroupSummaries(
    profileId: string,
    groups: readonly GroupSummary[],
    signal?: AbortSignal,
  ): Promise<void> {
    await this.withExclusiveTransaction(async (transaction) => {
      throwIfAborted(signal);
      await transaction.runAsync(
        "delete from cached_group_summaries where profile_id = ?",
        profileId,
      );
      for (const group of groups) {
        await transaction.runAsync(
          "insert into cached_group_summaries (profile_id,id,name,created_at) values (?,?,?,?)",
          profileId,
          group.id,
          group.name,
          group.createdAt,
        );
      }
      // Remove revoked memberships from disk; keep the outbox for conflict handling.
      const removed = await transaction.getAllAsync<{ id: string }>(
        `select g.id from cached_groups g join cached_group_members m on m.group_id = g.id
         where m.profile_id = ? and not exists (
           select 1 from cached_group_summaries s where s.profile_id = ? and s.id = g.id
         )`,
        profileId,
        profileId,
      );
      for (const { id } of removed) await removeGroupCache(transaction, id);
      await setMetadata(transaction, `groups_loaded:${profileId}`, "true");
      throwIfAborted(signal);
    });
  }

  async removeCachedGroup(groupId: string): Promise<void> {
    await this.withExclusiveTransaction((transaction) =>
      removeGroupCache(transaction, groupId),
    );
  }

  async replaceWithServerSnapshot(
    detail: GroupDetail,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.withExclusiveTransaction(async (transaction) => {
      throwIfAborted(signal);
      const pending = await transaction.getAllAsync<PendingRow>(
        "select sequence,payload,status,attempts,last_error from pending_operations where group_id = ? and status = 'pending' order by sequence",
        detail.group.id,
      );
      let projection = detail;
      for (const row of pending) {
        projection = applyOperationLocally(
          projection,
          parseJson<ShoppingOperation>(row.payload),
        );
      }
      await writeGroupDetail(transaction, projection);
      await setMetadata(
        transaction,
        "last_synced_at",
        new Date().toISOString(),
      );
      await setMetadata(transaction, "last_sync_error", "");
      throwIfAborted(signal);
    });
  }

  async enqueue(operation: ShoppingOperation): Promise<void> {
    await this.withExclusiveTransaction(async (transaction) => {
      const existing = await transaction.getFirstAsync<{
        operation_id: string;
      }>(
        "select operation_id from pending_operations where operation_id = ?",
        operation.operationId,
      );
      if (existing) return;

      const detail = await readGroupDetail(
        transaction,
        operation.groupId,
        false,
      );
      if (!detail) {
        throw new Error(
          "La lista debe haberse cargado antes de editarla sin conexión.",
        );
      }
      await writeLocalChanges(
        transaction,
        detail,
        applyOperationLocally(detail, operation),
      );
      await transaction.runAsync(
        `insert into pending_operations
          (operation_id, group_id, kind, payload, status, attempts, created_at)
         values (?, ?, ?, ?, 'pending', 0, ?)`,
        operation.operationId,
        operation.groupId,
        operation.kind,
        JSON.stringify(operation),
        operation.createdAt,
      );
    });
  }

  async nextPending(): Promise<PendingOperationRecord | null> {
    const database = await this.database();
    const row = await database.getFirstAsync<PendingRow>(
      "select sequence,payload,status,attempts,last_error from pending_operations where status = 'pending' order by sequence limit 1",
    );
    return row ? mapPendingRow(row) : null;
  }

  async acknowledge(
    operation: ShoppingOperation,
    serverIntent?: ShoppingIntent,
  ): Promise<void> {
    await this.withExclusiveTransaction(async (transaction) => {
      if (operation.kind === "add_intent" && serverIntent) {
        const localId = operation.localIntent.id;
        // The server assigns a new id to the same addition. Keep one event.
        await transaction.runAsync(
          "update or ignore shopping_product_additions set intent_id = ? where intent_id = ?",
          serverIntent.id,
          localId,
        );
        await transaction.runAsync(
          "delete from shopping_product_additions where intent_id = ?",
          localId,
        );
        const localRow = await transaction.getFirstAsync<JsonRow>(
          "select data from cached_shopping_intents where id = ?",
          localId,
        );
        const projected = localRow
          ? { ...parseJson<ShoppingIntent>(localRow.data), id: serverIntent.id }
          : serverIntent;
        await transaction.runAsync(
          "delete from cached_shopping_intents where id = ?",
          localId,
        );
        await transaction.runAsync(
          `insert or replace into cached_shopping_intents (id, shopping_list_id, data)
           select ?, ?, ?
           where exists (select 1 from cached_lists where id = ?)`,
          serverIntent.id,
          serverIntent.shopping_list_id,
          JSON.stringify(projected),
          serverIntent.shopping_list_id,
        );

        const laterRows = await transaction.getAllAsync<{
          operation_id: string;
          payload: string;
        }>(
          "select operation_id,payload from pending_operations where sequence > (select sequence from pending_operations where operation_id = ?)",
          operation.operationId,
        );
        for (const row of laterRows) {
          const remapped = remapIntentId(
            parseJson<ShoppingOperation>(row.payload),
            localId,
            serverIntent.id,
          );
          await transaction.runAsync(
            "update pending_operations set payload = ? where operation_id = ?",
            JSON.stringify(remapped),
            row.operation_id,
          );
        }
      }
      await transaction.runAsync(
        "delete from pending_operations where operation_id = ?",
        operation.operationId,
      );
    });
  }

  async markConflict(operationId: string, error: string): Promise<void> {
    await this.withExclusiveTransaction(async (transaction) => {
      await transaction.runAsync(
        "update pending_operations set status = 'conflict', attempts = attempts + 1, last_error = ? where operation_id = ?",
        error,
        operationId,
      );
      await setMetadata(transaction, "last_sync_error", error);
    });
  }

  async recordSyncError(error: string): Promise<void> {
    await this.withExclusiveTransaction(async (transaction) => {
      await transaction.runAsync(
        "update pending_operations set attempts = attempts + 1, last_error = ? where operation_id = (select operation_id from pending_operations where status = 'pending' order by sequence limit 1)",
        error,
      );
      await setMetadata(transaction, "last_sync_error", error);
    });
  }

  async getSyncStatus(): Promise<LocalSyncStatus> {
    const database = await this.database();
    const counts = await database.getFirstAsync<{
      pending_count: number;
      conflict_count: number;
    }>(
      `select
        sum(case when status = 'pending' then 1 else 0 end) as pending_count,
        sum(case when status = 'conflict' then 1 else 0 end) as conflict_count
       from pending_operations`,
    );
    const metadata = await database.getAllAsync<{ key: string; value: string }>(
      "select key,value from sync_metadata where key in ('last_sync_error', 'last_synced_at')",
    );
    const values = new Map(metadata.map((row) => [row.key, row.value]));
    return {
      pendingCount: counts?.pending_count ?? 0,
      conflictCount: counts?.conflict_count ?? 0,
      lastError: values.get("last_sync_error") || null,
      lastSyncedAt: values.get("last_synced_at") || null,
    };
  }

  private database(): Promise<Database> {
    this.databasePromise ??= openDatabase();
    return this.databasePromise;
  }

  private withExclusiveTransaction(
    operation: (transaction: Database) => Promise<void>,
  ): Promise<void> {
    const result = this.writeQueue.then(async () => {
      const database = await this.database();
      await database.withExclusiveTransactionAsync(operation);
    });
    this.writeQueue = result.catch(() => undefined);
    return result;
  }
}

async function openDatabase(): Promise<Database> {
  const database = await SQLite.openDatabaseAsync(DATABASE_NAME);
  const version = await database.getFirstAsync<{ user_version: number }>(
    "pragma user_version",
  );
  await database.execAsync(`
    pragma journal_mode = WAL;
    pragma foreign_keys = ON;
    create table if not exists cached_groups (
      id text primary key not null,
      data text not null,
      created_at text not null,
      cached_at text not null
    );
    create table if not exists cached_group_summaries (
      profile_id text not null,
      id text not null,
      name text not null,
      created_at text not null,
      primary key (profile_id,id)
    );
    create table if not exists cached_lists (
      id text primary key not null,
      group_id text not null,
      data text not null,
      foreign key (group_id) references cached_groups(id) on delete cascade
    );
    create index if not exists cached_lists_group_idx on cached_lists(group_id);
    create table if not exists cached_shopping_intents (
      id text primary key not null,
      shopping_list_id text not null,
      data text not null,
      foreign key (shopping_list_id) references cached_lists(id) on delete cascade
    );
    create index if not exists cached_intents_list_idx on cached_shopping_intents(shopping_list_id);
    create table if not exists shopping_product_additions (
      intent_id text primary key not null,
      group_id text not null,
      data text not null,
      added_at text not null
    );
    create index if not exists shopping_product_additions_group_idx
      on shopping_product_additions(group_id);
    create table if not exists cached_group_members (
      group_id text not null,
      profile_id text not null,
      data text not null,
      primary key (group_id, profile_id),
      foreign key (group_id) references cached_groups(id) on delete cascade
    );
    create table if not exists pending_operations (
      sequence integer primary key autoincrement,
      operation_id text unique not null,
      group_id text not null,
      kind text not null,
      payload text not null,
      status text not null check (status in ('pending', 'conflict')),
      attempts integer not null default 0,
      last_error text,
      created_at text not null
    );
    create index if not exists pending_operations_replay_idx
      on pending_operations(status, sequence);
    create table if not exists sync_metadata (
      key text primary key not null,
      value text not null
    );
  `);
  // Backfill is a migration, not work to repeat on every cold start.
  if ((version?.user_version ?? 0) < 2) {
    await database.execAsync(`
      insert or ignore into shopping_product_additions (intent_id, group_id, data, added_at)
        select intent.id, list.group_id,
          json_object('normalizedName', json_extract(intent.data, '$.normalized_name'),
            'variant', json_extract(intent.data, '$.variant'),
            'brandPreference', json_extract(intent.data, '$.brand_preference'),
            'addedAt', json_extract(intent.data, '$.created_at')),
          json_extract(intent.data, '$.created_at')
        from cached_shopping_intents intent
        join cached_lists list on list.id = intent.shopping_list_id;
    `);
  }
  if ((version?.user_version ?? 0) < 3)
    await database.execAsync("pragma user_version = 3");
  return database;
}

async function readGroupDetail(
  database: Database,
  groupId: string,
  includeFrequentProducts = true,
): Promise<GroupDetail | null> {
  const groupRow = await database.getFirstAsync<JsonRow>(
    "select data from cached_groups where id = ?",
    groupId,
  );
  if (!groupRow) return null;
  const listRows = await database.getAllAsync<JsonRow>(
    "select data from cached_lists where group_id = ? order by rowid",
    groupId,
  );
  const memberRows = await database.getAllAsync<JsonRow>(
    "select data from cached_group_members where group_id = ? order by rowid",
    groupId,
  );
  const intentRows = await database.getAllAsync<JsonRow>(
    `select i.data from cached_shopping_intents i join cached_lists l on l.id = i.shopping_list_id
     where l.group_id = ? order by l.rowid,i.rowid`,
    groupId,
  );
  const intents = intentRows.map(({ data }) => parseJson<ShoppingIntent>(data));
  const additions = includeFrequentProducts
    ? await database.getAllAsync<JsonRow>(
        "select data from shopping_product_additions where group_id = ? and added_at >= ?",
        groupId,
        new Date(
          Date.now() - FREQUENT_PRODUCT_WINDOW_DAYS * 86_400_000,
        ).toISOString(),
      )
    : [];
  return {
    group: parseJson<GroupDetail["group"]>(groupRow.data),
    lists: listRows.map(({ data }) =>
      parseJson<GroupDetail["lists"][number]>(data),
    ),
    intents,
    frequentProducts: rankFrequentProducts(
      additions.map(({ data }) => parseJson<ProductAddition>(data)),
    ),
    members: memberRows.map(({ data }) =>
      parseJson<GroupDetail["members"][number]>(data),
    ),
  };
}

async function removeGroupCache(
  database: Database,
  groupId: string,
): Promise<void> {
  // Explicit deletes also work on Expo exclusive transaction connections where
  // foreign_keys may be disabled.
  await database.runAsync(
    "delete from cached_shopping_intents where shopping_list_id in (select id from cached_lists where group_id = ?)",
    groupId,
  );
  await database.runAsync(
    "delete from cached_lists where group_id = ?",
    groupId,
  );
  await database.runAsync(
    "delete from cached_group_members where group_id = ?",
    groupId,
  );
  await database.runAsync("delete from cached_groups where id = ?", groupId);
  await database.runAsync(
    "delete from cached_group_summaries where id = ?",
    groupId,
  );
  await database.runAsync(
    "delete from shopping_product_additions where group_id = ?",
    groupId,
  );
}

async function writeAddition(
  database: Database,
  groupId: string,
  intent: ShoppingIntent,
): Promise<void> {
  const addition: ProductAddition = {
    normalizedName: intent.normalized_name,
    variant: intent.variant,
    brandPreference: intent.brand_preference,
    addedAt: intent.created_at,
  };
  await database.runAsync(
    `insert into shopping_product_additions (intent_id,group_id,data,added_at) values (?,?,?,?)
     on conflict(intent_id) do update set data = excluded.data`,
    intent.id,
    groupId,
    JSON.stringify(addition),
    intent.created_at,
  );
}

async function writeLocalChanges(
  database: Database,
  previous: GroupDetail,
  next: GroupDetail,
): Promise<void> {
  const remaining = new Set(next.intents.map((intent) => intent.id));
  for (const intent of previous.intents) {
    if (!remaining.has(intent.id))
      await database.runAsync(
        "delete from cached_shopping_intents where id = ?",
        intent.id,
      );
  }
  const lists = new Map(previous.lists.map((list) => [list.id, list]));
  for (const list of next.lists) {
    if (lists.get(list.id) !== list)
      await database.runAsync(
        "update cached_lists set data = ? where id = ?",
        JSON.stringify(list),
        list.id,
      );
    lists.delete(list.id);
  }
  for (const id of lists.keys())
    await database.runAsync("delete from cached_lists where id = ?", id);
  const intents = new Map(
    previous.intents.map((intent) => [intent.id, intent]),
  );
  for (const intent of next.intents) {
    const original = intents.get(intent.id);
    if (original === intent) continue;
    await database.runAsync(
      `insert into cached_shopping_intents (id,shopping_list_id,data) values (?,?,?)
       on conflict(id) do update set data = excluded.data`,
      intent.id,
      intent.shopping_list_id,
      JSON.stringify(intent),
    );
    if (
      !original ||
      original.normalized_name !== intent.normalized_name ||
      original.variant !== intent.variant ||
      original.brand_preference !== intent.brand_preference
    ) {
      await writeAddition(database, next.group.id, intent);
    }
  }
}

async function writeGroupDetail(database: Database, detail: GroupDetail) {
  await database.runAsync(
    "insert or replace into cached_groups (id,data,created_at,cached_at) values (?, ?, ?, ?)",
    detail.group.id,
    JSON.stringify(detail.group),
    detail.group.created_at,
    new Date().toISOString(),
  );
  await database.runAsync(
    `delete from cached_shopping_intents
     where shopping_list_id in (
       select id from cached_lists where group_id = ?
     )`,
    detail.group.id,
  );
  await database.runAsync(
    "delete from cached_lists where group_id = ?",
    detail.group.id,
  );
  await database.runAsync(
    "delete from cached_group_members where group_id = ?",
    detail.group.id,
  );
  for (const list of detail.lists) {
    await database.runAsync(
      "insert into cached_lists (id,group_id,data) values (?, ?, ?)",
      list.id,
      detail.group.id,
      JSON.stringify(list),
    );
  }
  for (const intent of detail.intents) {
    // History survives removal from the current basket. Re-reading or editing
    // an existing intent updates its label without counting another addition.
    const addition: ProductAddition = {
      normalizedName: intent.normalized_name,
      variant: intent.variant,
      brandPreference: intent.brand_preference,
      addedAt: intent.created_at,
    };
    await database.runAsync(
      `insert into shopping_product_additions (intent_id,group_id,data,added_at)
       values (?, ?, ?, ?)
       on conflict(intent_id) do update set data = excluded.data`,
      intent.id,
      detail.group.id,
      JSON.stringify(addition),
      intent.created_at,
    );
    await database.runAsync(
      "insert into cached_shopping_intents (id,shopping_list_id,data) values (?, ?, ?)",
      intent.id,
      intent.shopping_list_id,
      JSON.stringify(intent),
    );
  }
  for (const member of detail.members) {
    await database.runAsync(
      "insert into cached_group_members (group_id,profile_id,data) values (?, ?, ?)",
      detail.group.id,
      member.profile_id,
      JSON.stringify(member),
    );
  }
}

async function setMetadata(database: Database, key: string, value: string) {
  await database.runAsync(
    "insert into sync_metadata (key,value) values (?, ?) on conflict(key) do update set value = excluded.value",
    key,
    value,
  );
}

function mapPendingRow(row: PendingRow): PendingOperationRecord {
  return {
    sequence: row.sequence,
    operation: parseJson<ShoppingOperation>(row.payload),
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
  };
}

function parseJson<T>(value: string): T {
  return JSON.parse(value) as T;
}

export const sqliteShoppingStore = new SQLiteShoppingStore();
