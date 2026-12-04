import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupDetail, GroupSummary } from "../features/groups/types";
import {
  useGroupDetailQuery,
  useGroupsQuery,
} from "../features/groups/queries";
import { getGroupDetail, listGroups } from "../repositories/groups-repository";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { store } = vi.hoisted(() => ({
  store: {
    initialize: vi.fn(),
    getGroupDetail: vi.fn(),
    listCachedGroups: vi.fn(),
    replaceWithServerSnapshot: vi.fn(),
    replaceGroupSummaries: vi.fn(),
    removeCachedGroup: vi.fn(),
  },
}));
vi.mock("./sqlite-shopping-store", () => ({ sqliteShoppingStore: store }));
vi.mock("./offline-sync-provider", () => ({ useOfflineSync: () => ({}) }));
vi.mock("../features/auth/session-provider", () => ({
  useSession: () => ({ status: "ready", session: { user: { id: "user" } } }),
}));
vi.mock("../services/supabase", () => ({ getSupabaseClient: vi.fn() }));
vi.mock("../repositories/groups-repository", () => ({
  getGroupDetail: vi.fn(),
  listGroups: vi.fn(),
  shoppingSyncBackend: {},
  createGroup: vi.fn(),
  generateGroupInvite: vi.fn(),
  joinGroup: vi.fn(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const cached: GroupDetail = {
  group: {
    id: "group",
    name: "Local",
    created_at: "2026-12-04",
    updated_at: "2026-12-04",
    created_by: "user",
  },
  lists: [],
  intents: [],
  members: [],
};
const summaries: GroupSummary[] = [
  { id: "group", name: "Local", createdAt: "2026-12-04" },
];

function Probe() {
  const groups = useGroupsQuery();
  const detail = useGroupDetailQuery("group");
  return React.createElement("div", {
    "data-testid": "probe",
    group: groups.data?.[0]?.name,
    detail: detail.data?.group.name,
    fetching: detail.isFetching,
    error: detail.isError,
  });
}

describe("cache-first group queries", () => {
  let client: QueryClient;
  let renderer: ReactTestRenderer;
  let remote: ReturnType<typeof deferred<GroupDetail>>;
  let remoteGroups: ReturnType<typeof deferred<readonly GroupSummary[]>>;
  async function flush() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  async function mount() {
    await act(() => {
      renderer = create(
        <QueryClientProvider client={client}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    await flush();
  }
  beforeEach(() => {
    vi.resetAllMocks();
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    remote = deferred<GroupDetail>();
    remoteGroups = deferred<readonly GroupSummary[]>();
    vi.mocked(getGroupDetail).mockReturnValue(remote.promise);
    vi.mocked(listGroups).mockReturnValue(remoteGroups.promise);
    store.getGroupDetail.mockResolvedValue(cached);
    store.listCachedGroups.mockResolvedValue(summaries);
    store.replaceWithServerSnapshot.mockImplementation(
      (detail: GroupDetail) => {
        store.getGroupDetail.mockResolvedValue(detail);
        return Promise.resolve();
      },
    );
  });
  afterEach(async () => {
    await act(async () => {
      await client.cancelQueries();
      renderer?.unmount();
      client.clear();
    });
  });

  it("renders local groups and articles while the server is still pending, then refreshes", async () => {
    await mount();
    expect(
      renderer.root.findByProps({ "data-testid": "probe" }).props,
    ).toMatchObject({ group: "Local", detail: "Local", fetching: true });
    expect(store.getGroupDetail).toHaveBeenCalledWith("group", "user");
    expect(store.listCachedGroups).toHaveBeenCalledWith("user");
    remote.resolve({ ...cached, group: { ...cached.group, name: "Servidor" } });
    remoteGroups.resolve([{ ...summaries[0]!, name: "Servidor" }]);
    await flush();
    expect(
      renderer.root.findByProps({ "data-testid": "probe" }).props,
    ).toMatchObject({ group: "Servidor", detail: "Servidor", fetching: false });
  });

  it("does not persist a remote response after cancellation", async () => {
    await mount();
    await act(() => client.cancelQueries());
    remote.resolve(cached);
    remoteGroups.resolve(summaries);
    await flush();
    expect(store.replaceWithServerSnapshot).not.toHaveBeenCalled();
    expect(store.replaceGroupSummaries).not.toHaveBeenCalled();
    expect(vi.mocked(getGroupDetail).mock.calls[0]?.[1]?.aborted).toBe(true);
  });

  it("removes a revoked group instead of falling back to an old snapshot", async () => {
    await mount();
    remote.reject({ code: "PGRST116", message: "Group no longer accessible" });
    remoteGroups.resolve([]);
    await flush();
    expect(store.removeCachedGroup).toHaveBeenCalledWith("group");
    expect(
      renderer.root.findByProps({ "data-testid": "probe" }).props,
    ).toMatchObject({ error: true });
  });

  it("preserves edits made while a failing network request was pending", async () => {
    await mount();
    store.getGroupDetail.mockResolvedValue({
      ...cached,
      group: { ...cached.group, name: "Cambio local" },
    });
    remote.reject(new Error("Offline"));
    remoteGroups.resolve(summaries);
    await flush();
    expect(
      renderer.root.findByProps({ "data-testid": "probe" }).props,
    ).toMatchObject({ detail: "Cambio local", error: false });
  });
});
