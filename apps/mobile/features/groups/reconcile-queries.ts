import type { QueryClient } from "@tanstack/react-query";
import type { GroupDetail } from "./types";
import { groupKeys } from "./query-keys";

interface Reconciliation {
  running: boolean;
  queued: boolean;
}
const scheduled = new WeakMap<QueryClient, Map<string, Reconciliation>>();

export async function invalidateListQueries(
  queryClient: QueryClient,
  listIds: readonly string[],
  supermarkets = false,
): Promise<void[]> {
  const ids = [...new Set(listIds)];
  if (supermarkets)
    await Promise.all(
      ids.map((listId) =>
        queryClient.invalidateQueries(
          { queryKey: ["supermarkets", "list", listId] },
          { cancelRefetch: false },
        ),
      ),
    );
  return Promise.all(
    ids.flatMap((listId) => [
      queryClient.invalidateQueries(
        { queryKey: ["basket-comparison", listId] },
        { cancelRefetch: false },
      ),
      queryClient.invalidateQueries(
        { queryKey: ["product-search", listId] },
        { cancelRefetch: false },
      ),
    ]),
  );
}

export function invalidateGroupListQueries(
  queryClient: QueryClient,
  groupId: string,
): Promise<void[]> {
  return invalidateListQueries(
    queryClient,
    queryClient
      .getQueriesData<GroupDetail>({
        queryKey: groupKeys.detailScope(groupId),
      })
      .flatMap(([, detail]) => detail?.lists.map((list) => list.id) ?? []),
  );
}

export function scheduleGroupReconciliation(
  queryClient: QueryClient,
  groupId: string,
): void {
  scheduleReconciliation(queryClient, `detail:${groupId}`, () =>
    reconcileGroup(queryClient, groupId),
  );
}

export function scheduleGroupsListReconciliation(
  queryClient: QueryClient,
): void {
  scheduleReconciliation(queryClient, "groups-list", () =>
    queryClient.invalidateQueries(
      { queryKey: ["groups", "list"], type: "active" },
      { cancelRefetch: false },
    ),
  );
}

function scheduleReconciliation(
  queryClient: QueryClient,
  scope: string,
  reconcile: () => Promise<void>,
): void {
  let groups = scheduled.get(queryClient);
  if (!groups) {
    groups = new Map();
    scheduled.set(queryClient, groups);
  }
  const existing = groups.get(scope);
  if (existing) {
    if (existing.running) existing.queued = true;
    return;
  }
  const state = { running: false, queued: false };
  groups.set(scope, state);
  setTimeout(() => {
    state.running = true;
    const finish = () => {
      groups.delete(scope);
      if (state.queued) scheduleReconciliation(queryClient, scope, reconcile);
    };
    void reconcile().then(finish, finish);
  }, 120);
}

async function reconcileGroup(
  queryClient: QueryClient,
  groupId: string,
): Promise<void> {
  const queryKey = groupKeys.detailScope(groupId);
  const existing = queryClient.getQueryCache().findAll({ queryKey });
  const listIds = existing.flatMap(
    (query) =>
      (query.state.data as GroupDetail | undefined)?.lists.map(
        (list) => list.id,
      ) ?? [],
  );
  // An event can arrive during an older snapshot request. Wait for it before
  // fetching again, rather than cancelling/restarting it for every broadcast.
  await Promise.all(
    existing.flatMap((query) =>
      query.promise ? [query.promise.catch(() => undefined)] : [],
    ),
  );
  await queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false });
  const updated = queryClient.getQueriesData<GroupDetail>({ queryKey });
  await invalidateListQueries(
    queryClient,
    [
      ...listIds,
      ...updated.flatMap(
        ([, detail]) => detail?.lists.map((list) => list.id) ?? [],
      ),
    ],
    true,
  );
}
