import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scheduleGroupReconciliation } from "./reconcile-queries";
import { groupKeys } from "./query-keys";
import type { GroupDetail } from "./types";

describe("coordinated group reconciliation", () => {
  let client: QueryClient;
  let unsubscribe: () => void;
  const fixture = {
    group: { id: "group" },
    lists: [{ id: "list" }],
    intents: [],
    members: [],
  } as unknown as GroupDetail;
  beforeEach(() => {
    vi.useFakeTimers();
    client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
  });
  afterEach(() => {
    unsubscribe?.();
    client.clear();
    vi.useRealTimers();
  });

  it("coalesces startup, foreground and broadcast events and scopes invalidations", async () => {
    const fetch = vi.fn().mockResolvedValue(fixture);
    unsubscribe = new QueryObserver(client, {
      queryKey: groupKeys.detail("user", "group"),
      queryFn: fetch,
      initialData: fixture,
    }).subscribe(() => {});
    client.setQueryData(["product-search", "other-list", "leche"], []);
    client.setQueryData(["product-search", "list", "leche"], []);
    client.setQueryData(["basket-comparison", "other-list"], []);
    scheduleGroupReconciliation(client, "group");
    scheduleGroupReconciliation(client, "group");
    await vi.advanceTimersByTimeAsync(60);
    scheduleGroupReconciliation(client, "group");
    await vi.advanceTimersByTimeAsync(60);
    expect(fetch).toHaveBeenCalledOnce();
    expect(
      client.getQueryState(["product-search", "list", "leche"])?.isInvalidated,
    ).toBe(true);
    expect(
      client.getQueryState(["product-search", "other-list", "leche"])
        ?.isInvalidated,
    ).toBe(false);
    expect(
      client.getQueryState(["basket-comparison", "other-list"])?.isInvalidated,
    ).toBe(false);
  });

  it("keeps one trailing refresh for events that arrive during an older snapshot", async () => {
    let finish!: (detail: GroupDetail) => void;
    const pending = new Promise<GroupDetail>((resolve) => {
      finish = resolve;
    });
    const fetch = vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValue(fixture);
    unsubscribe = new QueryObserver(client, {
      queryKey: groupKeys.detail("user", "group"),
      queryFn: fetch,
      initialData: fixture,
    }).subscribe(() => {});
    scheduleGroupReconciliation(client, "group");
    await vi.advanceTimersByTimeAsync(120);
    scheduleGroupReconciliation(client, "group");
    scheduleGroupReconciliation(client, "group");
    expect(fetch).toHaveBeenCalledOnce();
    finish(fixture);
    await vi.advanceTimersByTimeAsync(120);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
