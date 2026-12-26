import React from "react";
import type { CapacityReport } from "@repospend/types";
import { apiFetch, demoNow } from "./demo";

export const CAPACITY_CHECK_MS = 60_000;
/** `report` is undefined until the first answer. `refreshing` is a check the user asked for. `failed` is the last whole check; each provider's own failure is in the report. */
export interface CapacityState { report: CapacityReport | null | undefined; busy: boolean; refreshing: boolean; failed: boolean; unreadable: boolean }

/** One set of readings for the whole dashboard, so every page shows the same check. */
export function createCapacityStore(request: typeof apiFetch, checkMs = CAPACITY_CHECK_MS) {
  let state: CapacityState = { report: undefined, busy: false, refreshing: false, failed: false, unreadable: false };
  let checking: { automatic?: Promise<void>; manual?: Promise<void> } = {};
  let timer: ReturnType<typeof setInterval> | undefined;
  // Checks are numbered too, so an automatic one that ends late never replaces a newer manual one.
  let started = 0;
  let succeeded = 0;
  let closed = new AbortController();
  // Answers are numbered by when they were asked for, so a slow read never replaces a newer check.
  let asked = 0;
  let shown = 0;
  const listeners = new Set<() => void>();
  const update = (next: Partial<CapacityState>) => {
    state = { ...state, ...next };
    listeners.forEach((listener) => listener());
  };
  const answer = async (init?: RequestInit) => {
    const response = await request("/api/capacity", { ...init, signal: closed.signal });
    if (!response.ok) throw new Error(String(response.status));
    return await response.json() as CapacityReport | null;
  };

  /** The last readings the local server holds. Never contacts a provider. */
  async function read(): Promise<void> {
    const order = ++asked;
    const { signal } = closed;
    try {
      const report = await answer();
      if (signal.aborted || order < shown) return;
      shown = order;
      update({ report, unreadable: false });
    } catch {
      if (!signal.aborted && state.report === undefined) update({ unreadable: true });
    }
  }
  /** Checks every provider now, whatever automatic check is running. The next automatic one is due a full minute later. */
  function check(): Promise<void> {
    if (timer) schedule();
    return checking.manual ??= run("manual");
  }
  /** The server answers this one with its last readings when another tab checked within the minute. */
  function automaticCheck(): Promise<void> {
    return checking.manual ?? (checking.automatic ??= run("automatic"));
  }
  function schedule(): void {
    clearInterval(timer);
    timer = setInterval(() => void automaticCheck(), checkMs);
  }
  async function run(kind: "automatic" | "manual"): Promise<void> {
    const { signal } = closed;
    const mine = checking;
    const number = ++started;
    update(kind === "manual" ? { busy: true, refreshing: true } : { busy: true });
    // Providers answer at different speeds, so an open capacity view shows each reading as it lands.
    const partial = setInterval(() => { if (listeners.size) void read(); }, 1500);
    try {
      const report = await answer({ method: "POST", headers: { "X-RepoSpend-Refresh": "usage", ...(kind === "automatic" ? { "X-RepoSpend-Priority": "background" } : {}) } });
      // A newer check already answered, so this one can only be older.
      if (signal.aborted || number < succeeded) return;
      shown = ++asked;
      succeeded = number;
      update({ report, failed: false, unreadable: false });
    } catch {
      if (!signal.aborted && number > succeeded) update({ failed: true });
    } finally {
      clearInterval(partial);
      delete mine[kind];
      if (!signal.aborted) update({ busy: Boolean(mine.automatic ?? mine.manual), refreshing: Boolean(mine.manual) });
    }
  }
  return {
    read,
    check,
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** Checks now and every minute until the returned function is called. The demo only reads its simulated limits. */
    start(checks: boolean): () => void {
      closed = new AbortController();
      // Deferred, so an immediately repeated mount (React Strict Mode) starts one check.
      const first = setTimeout(() => {
        void read();
        if (!checks) return;
        void automaticCheck();
        schedule();
      });
      return () => {
        clearTimeout(first);
        clearInterval(timer);
        timer = undefined;
        closed.abort();
        checking = {};
        update({ busy: false, refreshing: false });
      };
    },
  };
}

export const capacityStore = createCapacityStore(apiFetch);
export const useCapacity = () => React.useSyncExternalStore(capacityStore.subscribe, capacityStore.get);

/** Mount once in the app: provider checks run while the dashboard is open, whichever page it shows. */
export function useCapacityChecks(generation: number): void {
  React.useEffect(() => capacityStore.start(!demoNow), []);
  // A rescan or saved setting can change which other accounts are linked; that needs no provider check.
  React.useEffect(() => { if (generation) void capacityStore.read(); }, [generation]);
}
