import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "../auth/session-provider";
import {
  createGroup,
  generateGroupInvite,
  joinGroup,
} from "../../repositories/groups-repository";
import {
  createLocalIntent,
  enqueueShoppingOperation,
  getOfflineGroupDetail,
  isGroupAccessError,
  listOfflineGroups,
} from "../../offline/offline-shopping-repository";
import { useOfflineSync } from "../../offline/offline-sync-provider";
import { groupKeys } from "./query-keys";
import type { AddShoppingIntentInput, EditShoppingIntentInput } from "./types";
import type { GroupSummary } from "./types";
import type { ShoppingOperation } from "../../offline/types";
import {
  invalidateGroupListQueries,
  invalidateListQueries,
} from "./reconcile-queries";
import {
  automaticallyLinkProducts,
  undoAutomaticProductLinks,
} from "../../repositories/product-link-repository";

export function useGroupsQuery() {
  const session = useSession();
  const queryClient = useQueryClient();
  const profileId =
    session.status === "ready" ? session.session.user.id : "signed-out";
  return useQuery({
    queryKey: groupKeys.list(profileId),
    networkMode: "always",
    queryFn: ({ signal, queryKey }) =>
      listOfflineGroups(signal, {
        profileId,
        onCached: (cached) => {
          if (queryClient.getQueryData(queryKey) === undefined)
            queryClient.setQueryData(queryKey, cached);
        },
      }),
    enabled: session.status === "ready",
  });
}

export function useGroupDetailQuery(groupId: string) {
  const session = useSession();
  const queryClient = useQueryClient();
  const profileId =
    session.status === "ready" ? session.session.user.id : "signed-out";
  return useQuery({
    queryKey: groupKeys.detail(profileId, groupId),
    networkMode: "always",
    retry: (count, error) => !isGroupAccessError(error) && count < 1,
    queryFn: ({ signal, queryKey }) =>
      getOfflineGroupDetail(groupId, signal, {
        profileId,
        onCached: (cached) => {
          if (queryClient.getQueryData(queryKey) === undefined)
            queryClient.setQueryData(queryKey, cached);
        },
      }).catch((error: unknown) => {
        if (isGroupAccessError(error)) {
          queryClient.setQueryData<readonly GroupSummary[]>(
            groupKeys.list(profileId),
            (groups) => groups?.filter((group) => group.id !== groupId),
          );
        }
        throw error;
      }),
    enabled: session.status === "ready" && groupId.length > 0,
  });
}

export function useCreateGroupMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createGroup,
    onSuccess: async () =>
      queryClient.invalidateQueries({ queryKey: groupKeys.root }),
  });
}

export function useJoinGroupMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: joinGroup,
    onSuccess: async () =>
      queryClient.invalidateQueries({ queryKey: groupKeys.root }),
  });
}

export function useGenerateInviteMutation() {
  return useMutation({ mutationFn: generateGroupInvite });
}

export function useAddIntentMutation(groupId: string) {
  const queryClient = useQueryClient();
  const sync = useOfflineSync();
  return useMutation({
    networkMode: "always",
    mutationFn: async ({
      shoppingListId,
      rawText,
      normalizedName,
      productConceptId,
      operationId,
      ...structured
    }: {
      shoppingListId: string;
      operationId: string;
      productConceptId?: string | null;
    } & AddShoppingIntentInput) => {
      const localIntent = createLocalIntent({
        operationId,
        shoppingListId,
        rawText,
        normalizedName,
        ...(productConceptId === undefined ? {} : { productConceptId }),
        ...structured,
      });
      return enqueueShoppingOperation({
        kind: "add_intent",
        operationId,
        groupId,
        shoppingListId,
        localIntent,
        createdAt: localIntent.created_at,
      });
    },
    onSuccess: (detail) =>
      completeLocalMutation(queryClient, groupId, detail, sync),
  });
}

export function useToggleIntentMutation(groupId: string) {
  const queryClient = useQueryClient();
  const sync = useOfflineSync();
  return useMutation({
    networkMode: "always",
    mutationFn: ({
      intentId,
      checked,
      operationId,
    }: {
      intentId: string;
      checked: boolean;
      operationId: string;
    }) =>
      enqueueShoppingOperation({
        kind: "set_checked",
        operationId,
        groupId,
        intentId,
        checked,
        createdAt: new Date().toISOString(),
      }),
    onSuccess: (detail) =>
      completeLocalMutation(queryClient, groupId, detail, sync),
  });
}

export function useLinkProductMutation(groupId: string) {
  const queryClient = useQueryClient();
  const sync = useOfflineSync();
  return useMutation({
    networkMode: "always",
    mutationFn: (
      input: Omit<
        Extract<ShoppingOperation, { kind: "link_product" }>,
        "kind" | "groupId" | "createdAt"
      >,
    ) =>
      enqueueShoppingOperation({
        ...input,
        kind: "link_product",
        groupId,
        createdAt: new Date().toISOString(),
      }),
    onSuccess: (detail) =>
      completeLocalMutation(queryClient, groupId, detail, sync),
  });
}

export function useAutomaticProductLinksMutation(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      shoppingListId,
      operationId,
    }: {
      shoppingListId: string;
      operationId: string;
    }) => automaticallyLinkProducts(shoppingListId, operationId),
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: groupKeys.detailScope(groupId),
      });
      await invalidateGroupListQueries(queryClient, groupId);
    },
  });
}

export function useUndoProductLinksMutation(groupId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      batchId,
      operationId,
    }: {
      batchId: string;
      operationId: string;
    }) => undoAutomaticProductLinks(batchId, operationId),
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: groupKeys.detailScope(groupId),
      });
      await invalidateGroupListQueries(queryClient, groupId);
    },
  });
}

export function useEditIntentMutation(groupId: string) {
  const queryClient = useQueryClient();
  const sync = useOfflineSync();
  return useMutation({
    networkMode: "always",
    mutationFn: (variables: {
      intentId: string;
      input: EditShoppingIntentInput;
      operationId: string;
    }) =>
      enqueueShoppingOperation({
        kind: "edit_intent",
        groupId,
        ...variables,
        createdAt: new Date().toISOString(),
      }),
    onSuccess: (detail) =>
      completeLocalMutation(queryClient, groupId, detail, sync),
  });
}

export function useChangeIntentQuantityMutation(groupId: string) {
  const queryClient = useQueryClient();
  const sync = useOfflineSync();
  return useMutation({
    networkMode: "always",
    mutationFn: (variables: {
      intentId: string;
      direction: "increment" | "decrement";
      operationId: string;
    }) =>
      enqueueShoppingOperation({
        kind: "change_quantity",
        groupId,
        ...variables,
        createdAt: new Date().toISOString(),
      }),
    onSuccess: (detail) =>
      completeLocalMutation(queryClient, groupId, detail, sync),
  });
}

export function useDeleteIntentMutation(groupId: string) {
  const queryClient = useQueryClient();
  const sync = useOfflineSync();
  return useMutation({
    networkMode: "always",
    mutationFn: (variables: { intentId: string; operationId: string }) =>
      enqueueShoppingOperation({
        kind: "delete_intent",
        groupId,
        ...variables,
        createdAt: new Date().toISOString(),
      }),
    onSuccess: (detail) =>
      completeLocalMutation(queryClient, groupId, detail, sync),
  });
}

export function useUpdatePostalCodeMutation(groupId: string) {
  const queryClient = useQueryClient();
  const sync = useOfflineSync();
  return useMutation({
    networkMode: "always",
    mutationFn: ({
      shoppingListId,
      postalCode,
      operationId,
    }: {
      shoppingListId: string;
      postalCode: string;
      operationId: string;
    }) =>
      enqueueShoppingOperation({
        kind: "update_postal_code",
        operationId,
        groupId,
        shoppingListId,
        postalCode,
        createdAt: new Date().toISOString(),
      }),
    onSuccess: (detail) =>
      completeLocalMutation(queryClient, groupId, detail, sync),
  });
}

export function useDeleteListMutation(groupId: string) {
  const queryClient = useQueryClient();
  const sync = useOfflineSync();
  return useMutation({
    networkMode: "always",
    mutationFn: (variables: { shoppingListId: string; operationId: string }) =>
      enqueueShoppingOperation({
        kind: "delete_list",
        groupId,
        ...variables,
        createdAt: new Date().toISOString(),
      }),
    onSuccess: async (detail) => {
      await queryClient.cancelQueries({
        queryKey: groupKeys.detailScope(groupId),
      });
      completeLocalMutation(queryClient, groupId, detail, sync);
    },
  });
}

function completeLocalMutation(
  queryClient: ReturnType<typeof useQueryClient>,
  groupId: string,
  detail: Awaited<ReturnType<typeof enqueueShoppingOperation>>,
  sync: { refreshStatus: () => Promise<void>; syncNow: () => void },
): void {
  const previousListIds = queryClient
    .getQueriesData<Awaited<ReturnType<typeof enqueueShoppingOperation>>>({
      queryKey: groupKeys.detailScope(groupId),
    })
    .flatMap(([, previous]) => previous?.lists.map((list) => list.id) ?? []);
  queryClient.setQueriesData(
    { queryKey: groupKeys.detailScope(groupId), type: "active" },
    detail,
  );
  void sync.refreshStatus();
  void invalidateListQueries(queryClient, [
    ...previousListIds,
    ...detail.lists.map((list) => list.id),
  ]);
  sync.syncNow();
}
