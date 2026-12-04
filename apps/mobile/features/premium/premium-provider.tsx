import { useQuery } from "@tanstack/react-query";
import { useCallback, useState, type PropsWithChildren } from "react";
import { useSession } from "../auth/session-provider";
import { useOfflineSync } from "../../offline/offline-sync-provider";
import { getPremiumStatus } from "../../repositories/premium-repository";
import { PremiumContext } from "./premium-context";

export function PremiumProvider({ children }: PropsWithChildren) {
  const session = useSession();
  const sync = useOfflineSync();
  const [billingBusy, setBillingBusy] = useState(false);
  const userId =
    session.status === "ready" ? session.session.user.id : "signed-out";
  const query = useQuery({
    queryKey: ["premium", userId],
    queryFn: () => getPremiumStatus(userId),
    enabled: session.status === "ready" && sync.isOnline,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  const refetch = query.refetch;
  const refresh = useCallback(async () => {
    const result = await refetch({ throwOnError: true });
    if (!result.data) throw new Error("No se pudo comprobar Premium.");
    return result.data;
  }, [refetch]);
  return (
    <PremiumContext.Provider
      value={{
        status: query.data,
        error: query.error,
        isLoading: query.isLoading,
        billingBusy,
        setBillingBusy,
        refresh,
      }}
    >
      {children}
    </PremiumContext.Provider>
  );
}
