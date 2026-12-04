import NetInfo from "@react-native-community/netinfo";
import {
  focusManager,
  onlineManager,
  useQueryClient,
} from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState } from "react-native";

import { useSession } from "../features/auth/session-provider";
import { groupKeys } from "../features/groups/query-keys";
import type { GroupDetail } from "../features/groups/types";
import {
  invalidateListQueries,
  scheduleGroupReconciliation,
  scheduleGroupsListReconciliation,
} from "../features/groups/reconcile-queries";
import { getErrorMessage } from "../lib/errors";
import { setNetworkOnline } from "./network-state";
import { shoppingSyncEngine } from "./offline-shopping-repository";
import { sqliteShoppingStore } from "./sqlite-shopping-store";
import type { LocalSyncStatus } from "./types";

interface OfflineSyncValue extends LocalSyncStatus {
  isOnline: boolean;
  isSyncing: boolean;
  syncNow: () => void;
  refreshStatus: () => Promise<void>;
}

const EMPTY_STATUS: LocalSyncStatus = {
  pendingCount: 0,
  conflictCount: 0,
  lastError: null,
  lastSyncedAt: null,
};

const OfflineSyncContext = createContext<OfflineSyncValue | null>(null);

export function OfflineSyncProvider({ children }: PropsWithChildren) {
  const session = useSession();
  const queryClient = useQueryClient();
  const [isOnline, setIsOnline] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [status, setStatus] = useState<LocalSyncStatus>(EMPTY_STATUS);
  const running = useRef<Promise<void> | null>(null);
  const rerunRequested = useRef(false);
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onlineRef = useRef(true);
  const profileId = session.status === "ready" ? session.session.user.id : null;
  const currentProfileId = useRef(profileId);
  currentProfileId.current = profileId;
  const latestRun = useRef<() => void>(() => undefined);

  const refreshStatus = useCallback(async () => {
    await sqliteShoppingStore.initialize();
    setStatus(await sqliteShoppingStore.getSyncStatus());
  }, []);

  const runSync = useCallback(() => {
    if (
      !onlineRef.current ||
      !profileId ||
      currentProfileId.current !== profileId
    )
      return;
    if (running.current) {
      rerunRequested.current = true;
      return;
    }
    setIsSyncing(true);
    const task = shoppingSyncEngine
      .sync()
      .then(async (result) => {
        if (currentProfileId.current !== profileId) return;
        await refreshStatus();
        for (const groupId of result.affectedGroupIds) {
          const previous = queryClient.getQueriesData<GroupDetail>({
            queryKey: groupKeys.detailScope(groupId),
          });
          const detail = await sqliteShoppingStore.getGroupDetail(
            groupId,
            profileId,
          );
          if (detail) {
            await queryClient.cancelQueries({
              queryKey: groupKeys.detailScope(groupId),
            });
            queryClient.setQueriesData(
              { queryKey: groupKeys.detailScope(groupId) },
              detail,
            );
          }
          await invalidateListQueries(queryClient, [
            ...previous.flatMap(
              ([, data]) => data?.lists.map((list) => list.id) ?? [],
            ),
            ...(detail?.lists.map((list) => list.id) ?? []),
          ]);
        }
      })
      .catch(async (error: unknown) => {
        const message = getErrorMessage(error);
        try {
          await sqliteShoppingStore.recordSyncError(message);
          await refreshStatus();
        } catch (statusError) {
          setStatus((current) => ({
            ...current,
            lastError: getErrorMessage(statusError),
          }));
        }
      })
      .finally(() => {
        running.current = null;
        setIsSyncing(false);
        if (rerunRequested.current) {
          rerunRequested.current = false;
          queueMicrotask(() => latestRun.current());
        }
      });
    running.current = task;
  }, [profileId, queryClient, refreshStatus]);
  latestRun.current = runSync;

  const syncNow = useCallback(() => {
    if (syncTimer.current !== null) return;
    syncTimer.current = setTimeout(() => {
      syncTimer.current = null;
      runSync();
    }, 60);
  }, [runSync]);

  const reconcileActiveQueries = useCallback(() => {
    scheduleGroupsListReconciliation(queryClient);
    for (const query of queryClient
      .getQueryCache()
      .findAll({ queryKey: ["groups", "detail"], type: "active" })) {
      const groupId = query.queryKey[2];
      if (typeof groupId === "string")
        scheduleGroupReconciliation(queryClient, groupId);
    }
  }, [queryClient]);

  useEffect(() => {
    void refreshStatus();
    return NetInfo.addEventListener((network) => {
      const connected =
        network.isConnected === true && network.isInternetReachable !== false;
      const reconnected = connected && !onlineRef.current;
      onlineRef.current = connected;
      setNetworkOnline(connected);
      setIsOnline(connected);
      onlineManager.setOnline(connected);
      if (connected) syncNow();
      if (reconnected) reconcileActiveQueries();
    });
  }, [reconcileActiveQueries, refreshStatus, syncNow]);

  useEffect(() => {
    if (!profileId) return;
    syncNow();
    return () => {
      if (syncTimer.current !== null) clearTimeout(syncTimer.current);
      syncTimer.current = null;
    };
  }, [profileId, syncNow]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      const active = state === "active";
      focusManager.setFocused(active);
      if (active) {
        syncNow();
        reconcileActiveQueries();
      }
    });
    return () => subscription.remove();
  }, [reconcileActiveQueries, syncNow]);

  const value = useMemo<OfflineSyncValue>(
    () => ({ ...status, isOnline, isSyncing, syncNow, refreshStatus }),
    [isOnline, isSyncing, refreshStatus, status, syncNow],
  );
  return (
    <OfflineSyncContext.Provider value={value}>
      {children}
    </OfflineSyncContext.Provider>
  );
}

export function useOfflineSync(): OfflineSyncValue {
  const value = useContext(OfflineSyncContext);
  if (!value)
    throw new Error("useOfflineSync must be used inside OfflineSyncProvider");
  return value;
}
