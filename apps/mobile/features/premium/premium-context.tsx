import { createContext, useContext } from "react";
import type { PremiumStatus } from "./types";

export interface PremiumContextValue {
  status: PremiumStatus | undefined;
  error: Error | null;
  isLoading: boolean;
  billingBusy: boolean;
  setBillingBusy: (busy: boolean) => void;
  refresh: () => Promise<PremiumStatus>;
}
export const PremiumContext = createContext<PremiumContextValue>({
  status: undefined,
  error: null,
  isLoading: false,
  billingBusy: false,
  setBillingBusy: () => undefined,
  refresh: () =>
    Promise.reject(new Error("El estado de Premium no está disponible.")),
});
export const usePremium = () => useContext(PremiumContext);
