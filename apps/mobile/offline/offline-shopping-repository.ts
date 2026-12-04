import type {
  GroupDetail,
  GroupSummary,
  ShoppingIntent,
} from "../features/groups/types";
import type { ShoppingPackageType } from "@shopping-app/voice-parser";
import {
  getGroupDetail,
  listGroups,
  shoppingSyncBackend,
} from "../repositories/groups-repository";
import { isNetworkOnline } from "./network-state";
import { sqliteShoppingStore } from "./sqlite-shopping-store";
import { ShoppingSyncEngine } from "./sync-engine";
import type { ShoppingOperation } from "./types";
import { throwIfAborted } from "../lib/abort";

interface CacheOptions<T> {
  profileId: string;
  onCached: (cached: T) => void;
}

export function isGroupAccessError(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  return (
    error.code === "42501" ||
    error.code === "PGRST116" ||
    error.code === "P0002"
  );
}

export const shoppingSyncEngine = new ShoppingSyncEngine(
  sqliteShoppingStore,
  shoppingSyncBackend,
);

export async function getOfflineGroupDetail(
  groupId: string,
  signal?: AbortSignal,
  options?: CacheOptions<GroupDetail>,
): Promise<GroupDetail> {
  await sqliteShoppingStore.initialize();
  throwIfAborted(signal);
  const cached = await sqliteShoppingStore.getGroupDetail(
    groupId,
    options?.profileId,
  );
  throwIfAborted(signal);
  if (cached) options?.onCached(cached);
  if (isNetworkOnline()) {
    try {
      const remote = await getGroupDetail(groupId, signal);
      throwIfAborted(signal);
      await sqliteShoppingStore.replaceWithServerSnapshot(remote, signal);
      return (await sqliteShoppingStore.getGroupDetail(groupId)) ?? remote;
    } catch (error) {
      throwIfAborted(signal);
      if (isGroupAccessError(error)) {
        await sqliteShoppingStore.removeCachedGroup(groupId);
        throw error;
      }
      // Re-read so edits made while the network request was pending survive.
      const latest = await sqliteShoppingStore.getGroupDetail(
        groupId,
        options?.profileId,
      );
      if (latest) return latest;
      throw error;
    }
  }
  if (!cached)
    throw new Error("Esta lista todavía no está disponible sin conexión.");
  return cached;
}

export async function listOfflineGroups(
  signal?: AbortSignal,
  options?: CacheOptions<readonly GroupSummary[]>,
): Promise<readonly GroupSummary[]> {
  await sqliteShoppingStore.initialize();
  throwIfAborted(signal);
  const cached = await sqliteShoppingStore.listCachedGroups(options?.profileId);
  throwIfAborted(signal);
  if (cached.length > 0) options?.onCached(cached);
  if (isNetworkOnline()) {
    try {
      const groups = await listGroups(signal);
      throwIfAborted(signal);
      if (options)
        await sqliteShoppingStore.replaceGroupSummaries(
          options.profileId,
          groups,
          signal,
        );
      return groups;
    } catch {
      throwIfAborted(signal);
      // A cached group is more useful here than replacing the screen with a network error.
    }
  }
  return cached;
}

export async function enqueueShoppingOperation(
  operation: ShoppingOperation,
): Promise<GroupDetail> {
  await sqliteShoppingStore.initialize();
  await sqliteShoppingStore.enqueue(operation);
  const detail = await sqliteShoppingStore.getGroupDetail(operation.groupId);
  if (!detail) throw new Error("No se ha podido actualizar la caché local.");
  return detail;
}

export function createLocalIntent(input: {
  operationId: string;
  shoppingListId: string;
  rawText: string;
  normalizedName: string;
  productConceptId?: string | null;
  requestedQuantity?: number;
  requestedUnit?: string;
  packageCount?: number;
  packageSize?: number;
  packageUnit?: string;
  packageType?: ShoppingPackageType;
  totalAmount?: number;
  brandPreference?: string;
  variant?: string;
}): ShoppingIntent {
  const now = new Date().toISOString();
  return {
    id: `local:${input.operationId}`,
    shopping_list_id: input.shoppingListId,
    raw_text: input.rawText,
    normalized_name: input.normalizedName,
    requested_quantity: input.requestedQuantity ?? 1,
    requested_unit: input.requestedUnit ?? null,
    package_count: input.packageCount ?? null,
    package_size: input.packageSize ?? null,
    package_unit: input.packageUnit ?? null,
    package_type: input.packageType ?? null,
    total_amount: input.totalAmount ?? null,
    brand_preference: input.brandPreference ?? null,
    variant: input.variant ?? null,
    product_concept_id: input.productConceptId ?? null,
    linked_offer_id: null,
    product_link: null,
    concept_resolution_method: null,
    concept_resolution_score: null,
    checked: false,
    created_by: null,
    created_at: now,
    updated_at: now,
  };
}
