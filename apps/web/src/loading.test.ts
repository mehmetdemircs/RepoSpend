import { describe, expect, it, vi } from "vitest";
import { createReportCache, newestSnapshot } from "./report-cache";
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
