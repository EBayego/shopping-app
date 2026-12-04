import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OfflineSyncProvider } from "./offline-sync-provider";
import type { GroupDetail } from "../features/groups/types";
import { groupKeys } from "../features/groups/query-keys";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { sync, store, events } = vi.hoisted(() => ({
  sync: vi.fn(),
  store: {
    initialize: vi.fn(),
    getSyncStatus: vi.fn(),
    getGroupDetail: vi.fn(),
    recordSyncError: vi.fn(),
  },
  events: {
    network: null as
      | null
      | ((state: {
          isConnected: boolean;
          isInternetReachable: boolean;
        }) => void),
  },
}));
vi.mock("./offline-shopping-repository", () => ({
  shoppingSyncEngine: { sync },
}));
vi.mock("./sqlite-shopping-store", () => ({ sqliteShoppingStore: store }));
vi.mock("../features/auth/session-provider", () => ({
  useSession: () => ({ status: "ready", session: { user: { id: "user" } } }),
}));
vi.mock("react-native", () => ({
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock("@react-native-community/netinfo", () => ({
  default: {
    addEventListener: (listener: NonNullable<typeof events.network>) => {
      events.network = listener;
      listener({ isConnected: true, isInternetReachable: true });
      return () => {
        events.network = null;
      };
    },
  },
}));

describe("offline sync invalidation", () => {
  let client: QueryClient;
  let renderer: ReactTestRenderer;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    client = new QueryClient();
    store.getSyncStatus.mockResolvedValue({
      pendingCount: 0,
      conflictCount: 0,
      lastError: null,
      lastSyncedAt: null,
    });
    sync.mockResolvedValue({
      applied: 0,
      conflicts: 0,
      interrupted: false,
      affectedGroupIds: [],
    });
  });
  afterEach(async () => {
    await act(() => renderer?.unmount());
    client.clear();
    vi.clearAllTimers();
    vi.useRealTimers();
  });
  async function mount() {
    await act(() => {
      renderer = create(
        <QueryClientProvider client={client}>
          <OfflineSyncProvider />
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60);
    });
  }

  it("coalesces initial connectivity and session startup without invalidating unchanged data", async () => {
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await mount();
    expect(sync).toHaveBeenCalledOnce();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("publishes the reconciled snapshot and invalidates only its lists", async () => {
    const detail = {
      group: { id: "group" },
      lists: [{ id: "list" }],
      intents: [],
      members: [],
    } as unknown as GroupDetail;
    const updated = {
      ...detail,
      lists: [{ ...detail.lists[0]!, name: "Actualizada" }],
    };
    client.setQueryData(groupKeys.detail("user", "group"), detail);
    client.setQueryData(["product-search", "list", "leche"], []);
    client.setQueryData(["product-search", "other-list", "leche"], []);
    sync.mockResolvedValue({
      applied: 1,
      conflicts: 0,
      interrupted: false,
      affectedGroupIds: ["group"],
    });
    store.getGroupDetail.mockResolvedValue(updated);
    await mount();
    expect(client.getQueryData(groupKeys.detail("user", "group"))).toEqual(
      updated,
    );
    expect(
      client.getQueryState(["product-search", "list", "leche"])?.isInvalidated,
    ).toBe(true);
    expect(
      client.getQueryState(["product-search", "other-list", "leche"])
        ?.isInvalidated,
    ).toBe(false);
    expect(
      client.getQueryState(groupKeys.detail("user", "group"))?.isInvalidated,
    ).toBe(false);
  });
});
