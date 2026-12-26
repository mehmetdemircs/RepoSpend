import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createCapacityStore } from "./capacity-store";

const report = (label: string) => ({ copilotDetected: false, cursorEnabled: false, failed: [label], windows: [], unavailable: [] });
/** Every request waits until the test answers it. No provider or server is contacted. */
function harness() {
  const calls: Array<{ method: string; automatic: boolean; answer: (label: string) => Promise<void>; fail: () => Promise<void> }> = [];
  const store = createCapacityStore((_url, init) => new Promise<Response>((resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    calls.push({
      method: init?.method ?? "GET",
      automatic: new Headers(init?.headers).get("X-RepoSpend-Priority") === "background",
      answer: async (label) => { resolve(Response.json(report(label))); await vi.advanceTimersByTimeAsync(0); },
      fail: async () => { resolve(new Response("no", { status: 500 })); await vi.advanceTimersByTimeAsync(0); },
    });
  }));
  const posts = () => calls.filter((call) => call.method === "POST");
  const reads = () => calls.filter((call) => call.method === "GET");
  return { store, posts, reads, shown: () => store.get().report?.failed[0] };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it("checks on start and every minute, once per check, until it stops", async () => {
  const { store, posts } = harness();
  // React Strict Mode mounts twice.
  store.start(true)();
  const stop = store.start(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(posts()).toHaveLength(1);
  await posts()[0]!.answer("first");
  await vi.advanceTimersByTimeAsync(59_000);
  expect(posts()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(posts()).toHaveLength(2);
  // A slow check is joined by the next minute.
  await vi.advanceTimersByTimeAsync(60_000);
  expect(posts()).toHaveLength(2);
  expect(posts().every((post) => post.automatic)).toBe(true);
  stop();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(posts()).toHaveLength(2);
});

it("refreshes at once during an automatic check and waits a full minute before the next one", async () => {
  const { store, posts, shown } = harness();
  store.start(true);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(store.get()).toMatchObject({ busy: true, refreshing: false });
  void store.check();
  void store.check();
  expect(posts().map((post) => post.automatic)).toEqual([true, false]);
  expect(store.get().refreshing).toBe(true);
  await posts()[1]!.answer("manual");
  expect(store.get()).toMatchObject({ busy: true, refreshing: false, failed: false });
  // The older automatic check failing late does not undo the newer result.
  await posts()[0]!.fail();
  expect(store.get()).toMatchObject({ busy: false, failed: false });
  expect(shown()).toBe("manual");
  await vi.advanceTimersByTimeAsync(59_000);
  expect(posts()).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(posts()).toHaveLength(3);
});

it("ignores an older automatic result that arrives after a manual one", async () => {
  const { store, posts, shown } = harness();
  store.start(true);
  await vi.advanceTimersByTimeAsync(0);
  void store.check();
  await posts()[1]!.answer("manual");
  await posts()[0]!.answer("older");
  expect(shown()).toBe("manual");
  expect(store.get()).toMatchObject({ busy: false, failed: false });
  // The next minute's check still replaces it.
  await vi.advanceTimersByTimeAsync(60_000);
  await posts()[2]!.answer("next");
  expect(shown()).toBe("next");
});

it("shows readings as they land, only for an open view, and never lets a late read replace a check", async () => {
  const { store, posts, reads, shown } = harness();
  store.start(true);
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(reads()).toHaveLength(1);
  const close = store.subscribe(() => undefined);
  await vi.advanceTimersByTimeAsync(1_500);
  expect(reads()).toHaveLength(2);
  await reads()[1]!.answer("partial");
  expect(shown()).toBe("partial");
  await reads()[0]!.answer("older");
  expect(shown()).toBe("partial");
  await vi.advanceTimersByTimeAsync(1_500);
  await posts()[0]!.answer("checked");
  await reads()[2]!.answer("late");
  expect(shown()).toBe("checked");
  expect(store.get().busy).toBe(false);
  close();
});

it("keeps the last readings when a check fails and clears the failure after the next one", async () => {
  const { store, posts, shown } = harness();
  store.start(true);
  await vi.advanceTimersByTimeAsync(0);
  await posts()[0]!.answer("good");
  await vi.advanceTimersByTimeAsync(60_000);
  await posts()[1]!.fail();
  expect(store.get()).toMatchObject({ failed: true, busy: false });
  expect(shown()).toBe("good");
  void store.check();
  await posts()[2]!.answer("again");
  expect(store.get().failed).toBe(false);
});

it("only reads simulated limits in the demo", async () => {
  const { store, posts, reads } = harness();
  store.start(false);
  await vi.advanceTimersByTimeAsync(180_000);
  expect(posts()).toHaveLength(0);
  expect(reads()).toHaveLength(1);
});
