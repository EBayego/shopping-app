import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../auth/session-provider";
import { useOfflineSync } from "../../offline/offline-sync-provider";
import {
  listShoppingTemplates,
  mutateShoppingTemplate,
} from "../../repositories/shopping-templates-repository";
import { groupKeys } from "../groups/query-keys";
import type { TemplateMutation } from "./types";

export const templateKeys = {
  group: (groupId: string) => ["shopping-templates", groupId] as const,
  list: (groupId: string, profileId: string) =>
    ["shopping-templates", groupId, profileId] as const,
};

export function useShoppingTemplatesQuery(groupId: string) {
  const session = useSession();
  const sync = useOfflineSync();
  const profileId =
    session.status === "ready" ? session.session.user.id : "signed-out";
  return useQuery({
    queryKey: templateKeys.list(groupId, profileId),
    queryFn: ({ signal }) => listShoppingTemplates(groupId, signal),
    enabled: session.status === "ready" && sync.isOnline && Boolean(groupId),
  });
}

export function useShoppingTemplateMutation(groupId: string) {
  const queryClient = useQueryClient();
  const sync = useOfflineSync();
  return useMutation({
    // Offline operations must never sit paused and unexpectedly run on reconnect.
    networkMode: "always",
    mutationFn: (input: Omit<TemplateMutation, "groupId">) => {
      if (
        !sync.isOnline ||
        sync.isSyncing ||
        sync.pendingCount > 0 ||
        sync.conflictCount > 0
      )
        throw new Error(
          "Conéctate y sincroniza los cambios antes de usar las plantillas.",
        );
      return mutateShoppingTemplate({ ...input, groupId });
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: templateKeys.group(groupId),
        }),
        queryClient.invalidateQueries({
          queryKey: groupKeys.detailScope(groupId),
        }),
        queryClient.invalidateQueries({ queryKey: ["basket-comparison"] }),
        queryClient.invalidateQueries({ queryKey: ["product-search"] }),
      ]);
    },
  });
}
