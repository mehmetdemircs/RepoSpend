import { describe, expect, it, vi } from "vitest";
import { createReportCache, newestSnapshot, type PreparedRequest } from "./report-cache";
import { withRepoSessions } from "./ui-utils";
import type { Session } from "./app-types";

describe("report cache", () => {
  it("dedupes, serves exact scopes only and revalidates after the fresh window", async () => {
    const fetcher = vi.fn(async (key: string) => ({ key }));
    const cache = createReportCache(fetcher, 2, 1000);
    const [a, b] = await Promise.all([cache.load("q=a", 0), cache.load("q=a", 0)]);
    expect(a).toBe(b);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.read("q=a", 0)?.stale).toBe(false);
    expect(cache.read("q=b", 0)).toBeUndefined();
    expect(cache.read("q=a", 0, Date.now() + 1000)?.stale).toBe(true);
  });

  it("picks the newer options snapshot and expires it with the report's fresh window", () => {
    const dashboard = { data: "dashboard", at: 1_000 };
    const shell = { data: "shell", at: 2_000 };
    expect(newestSnapshot(dashboard, shell, 2_000)).toEqual({ data: "shell", stale: false });
    expect(newestSnapshot(dashboard, null, 2_000)).toEqual({ data: "dashboard", stale: false });
    // Still shown after a minute, but marked for a refetch on the next visit.
    expect(newestSnapshot(dashboard, shell, 62_000)).toEqual({ data: "shell", stale: true });
    expect(newestSnapshot(null, null, 0)).toEqual({ data: null, stale: true });
  });

  it("drops everything and ignores late responses when the scan generation changes", async () => {
    let release: (value: string) => void = () => {};
    const cache = createReportCache(() => new Promise<string>((resolve) => { release = resolve; }));
    const pending = cache.load("q", 1);
    expect(cache.read("q", 2)).toBeUndefined();
    release("old");
    await pending;
    expect(cache.read("q", 2)).toBeUndefined();
  });

  it("keeps the last good result when a refresh fails, and evicts the oldest scope", async () => {
    let fail = false;
    const cache = createReportCache(async (key: string) => {
      if (fail) throw new Error("offline");
      return key;
    }, 2);
    await cache.load("a", 0);
    fail = true;
    await expect(cache.load("a", 0)).rejects.toThrow("offline");
    expect(cache.read("a", 0)?.data).toBe("a");
    fail = false;
    await cache.load("b", 0);
    await cache.load("c", 0);
    expect(cache.read("a", 0)).toBeUndefined();
    expect(cache.read("c", 0)?.data).toBe("c");
  });
});

describe("preparing reports ahead", () => {
  const held = () => {
    const calls: Array<{ key: string; signal: AbortSignal; prepared: PreparedRequest | undefined; finish: (value: string) => void }> = [];
    const cache = createReportCache((key: string, signal: AbortSignal, prepared?: PreparedRequest) => new Promise<string>((resolve, reject) => {
      calls.push({ key, signal, prepared, finish: resolve });
      signal.addEventListener("abort", () => reject(signal.reason));
    }));
    return { cache, calls };
  };

  it("lets a page join the request in flight", async () => {
    const { cache, calls } = held();
    const prepared = cache.load("q", 0, true);
    const promote = calls[0]!.prepared!.opened = vi.fn();
    // Another preparation is not a page.
    void cache.load("q", 0, true);
    expect(promote).not.toHaveBeenCalled();
    const opened = cache.load("q", 0);
    void cache.load("q", 0);
    expect(calls).toHaveLength(1);
    expect(promote).toHaveBeenCalledTimes(1);
    calls[0]!.finish("report");
    expect(await opened).toBe("report");
    expect(await prepared).toBe("report");
    expect(cache.read("q", 0)?.stale).toBe(false);
  });

  it("stops prepared and opened requests for a scope the user left and keeps its last good result", async () => {
    const { cache, calls } = held();
    const first = cache.load("q", 0);
    calls[0]!.finish("old");
    await first;
    const left = [cache.load("q", 0, true), cache.load("r", 0)];
    cache.abandon();
    for (const request of left) await expect(request).rejects.toBeDefined();
    expect(cache.read("q", 0)?.data).toBe("old");
    // Opening it straight away starts a new request instead of joining the dropped one.
    const opened = cache.load("q", 0);
    calls[3]!.finish("new");
    expect(await opened).toBe("new");
    // A new scan generation stops them too.
    const late = cache.load("r", 0);
    cache.read("r", 1);
    await expect(late).rejects.toBeDefined();
  });
});

describe("dashboard payload", () => {
  it("regroups repo sessions from the single top-level list", () => {
    const sessions = [
      { id: "1", repoRoot: "/r/a" },
      { id: "2", repoRoot: "/r/b" },
      { id: "3", repoRoot: "/r/a" },
    ] as Session[];
    const data = withRepoSessions({ sessions, repos: [{ id: "/r/a" }, { id: "/r/b" }, { id: "/r/none" }] });
    expect(data.repos.map((repo) => (repo as unknown as { sessions: Session[] }).sessions.map((session) => session.id))).toEqual([["1", "3"], ["2"], []]);
  });
});
