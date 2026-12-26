import { describe, expect, it } from "vitest";
import { covers, createScanQueue, type ScanWindow } from "./scan-queue.js";

const day = 86_400_000;
const recent: ScanWindow = { fromMs: 10 * day };
const month: ScanWindow = { fromMs: 1 * day };
const all: ScanWindow = {};
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function harness(ttlMs = 60_000, scope = () => "s") {
  const started: Array<{ window: ScanWindow; cancelled: boolean; finish: (value?: string) => void; fail: (error: Error) => void }> = [];
  const queue = createScanQueue<string>((window) => {
    let finish!: (value?: string) => void;
    let fail!: (error: Error) => void;
    const done = new Promise<string>((resolve, reject) => {
      finish = (value = "data") => resolve(value);
      fail = reject;
    });
    const entry = { window, cancelled: false, finish, fail };
    started.push(entry);
    return { done, cancel: () => { entry.cancelled = true; fail(new Error("stopped")); } };
  }, scope, ttlMs, 4, 0);
  return { queue, started };
}

describe("scan queue", () => {
  it("knows which windows a wider scan can answer", () => {
    expect(covers(month, recent)).toBe(true);
    expect(covers(recent, month)).toBe(false);
    expect(covers(all, month)).toBe(true);
    expect(covers({ fromMs: day, toMs: 5 * day }, { fromMs: 2 * day })).toBe(false);
    expect(covers({ fromMs: day, toMs: 5 * day }, { fromMs: 2 * day, toMs: 4 * day })).toBe(true);
  });

  it("shares one scan between identical and narrower views", async () => {
    const { queue, started } = harness();
    const reads = Promise.all([queue.read(month), queue.read(month), queue.read(recent)]);
    started[0]!.finish("month");
    await reads;
    expect(started).toHaveLength(1);
    expect(queue.find(recent)?.data).toBe("month");
  });

  it("hands each view its data even when a settings change clears the results right after", async () => {
    const { queue, started } = harness();
    const reads = [queue.read(month), queue.read(recent)];
    // Runs before either view continues, as a cache refresh or another tab's save can.
    void reads[0]!.then(() => queue.clear());
    started[0]!.finish("month");
    expect(await Promise.all(reads)).toEqual(["month", "month"]);
    expect(queue.find(recent)).toBeUndefined();
    expect(started).toHaveLength(1);
    const again = queue.read(month);
    started[1]!.finish("after");
    expect(await again).toBe("after");
    const cached = queue.read(recent);
    queue.clear();
    expect(await cached).toBe("after");
  });

  it("stops a background scan for a waiting view and an all-history scan for a dated one", async () => {
    const { queue, started } = harness();
    const prepared = queue.read(month, { background: true });
    const everything = queue.read(all);
    await tick();
    expect(started[0]!.cancelled).toBe(true);
    expect(started[1]!.window).toBe(all);
    const visible = queue.read(recent);
    await tick();
    expect(started[1]!.cancelled).toBe(true);
    expect(started[2]!.window).toBe(recent);
    started[2]!.finish();
    await visible;
    await tick();
    // The all-history request was postponed, not dropped.
    started[3]!.finish("all");
    await everything;
    expect(queue.find(all)?.data).toBe("all");
    // So was the background one, and the wider result answers it without another scan.
    await prepared;
    expect(started).toHaveLength(4);
  });

  it("lets a visible view take over a background scan that covers it", async () => {
    const { queue, started } = harness();
    const browser = new AbortController();
    const prepared = queue.read(month, { background: true, signal: browser.signal });
    const visible = queue.read(recent);
    browser.abort(new Error("dropped"));
    await expect(prepared).rejects.toThrow("dropped");
    await tick();
    expect(started).toHaveLength(1);
    expect(started[0]!.cancelled).toBe(false);
    started[0]!.finish("month");
    await visible;
    expect(queue.find(recent)?.data).toBe("month");
    // A dated view still never waits for the whole history.
    queue.clear();
    void queue.read(all, { background: true });
    void queue.read(recent);
    await tick();
    expect(started[1]!.cancelled).toBe(true);
    expect(started[2]!.window).toBe(recent);
  });

  it("keeps a prepared read that a view opened ahead of other views' scans, without a second scan", async () => {
    const { queue, started } = harness();
    const opened = { background: true };
    const prepared = queue.read(recent, opened);
    queue.promote(opened);
    const other = queue.read(month);
    await tick();
    expect(started[0]!.cancelled).toBe(false);
    started[0]!.finish("recent");
    expect(await prepared).toBe("recent");
    await tick();
    expect(started.map((scan) => scan.window)).toEqual([recent, month]);
    started[1]!.finish();
    await other;
    // Still waiting when it is opened: it goes before the scan being prepared, and before older prepared reads.
    queue.clear();
    const [first, second] = [{ background: true }, { background: true }];
    const reads = [queue.read(recent, first), queue.read({ toMs: day }, { background: true }), queue.read(month, second)];
    queue.promote(second);
    await tick();
    expect(started[2]!.cancelled).toBe(true);
    expect(started[3]!.window).toBe(month);
    started[3]!.finish("month");
    expect(await reads[2]).toBe("month");
    expect(await reads[0]).toBe("month");
    await tick();
    started[4]!.finish("rest");
    expect(await reads[1]).toBe("rest");
    // Finished already: nothing to do.
    queue.promote(second);
    expect(started).toHaveLength(5);
  });

  it("runs a background scan only after every waiting view", async () => {
    const { queue, started } = harness();
    const visible = queue.read(recent);
    const prepared = queue.read(month, { background: true });
    const everything = queue.read(all);
    await tick();
    expect(started[0]!.cancelled).toBe(false);
    started[0]!.fail(new Error("disk"));
    await expect(visible).rejects.toThrow("disk");
    await tick();
    expect(started[1]!.window).toBe(all);
    started[1]!.fail(new Error("disk"));
    await expect(everything).rejects.toThrow("disk");
    await tick();
    expect(started[2]!.window).toBe(month);
    started[2]!.finish();
    await prepared;
  });

  it("stops an open view's scan once its browser leaves, unless the next request can use it", async () => {
    const { queue, started } = harness();
    const [first, second] = [new AbortController(), new AbortController()];
    const a = queue.read(month, { background: false, signal: first.signal });
    first.abort(new Error("left"));
    await expect(a).rejects.toThrow("left");
    // A changed filter asks again straight away.
    const b = queue.read(recent, { background: false, signal: second.signal });
    await tick();
    expect(started).toHaveLength(1);
    expect(started[0]!.cancelled).toBe(false);
    second.abort(new Error("left"));
    await expect(b).rejects.toThrow("left");
    await tick();
    expect(started[0]!.cancelled).toBe(true);
  });

  it("stops a background scan once its request is dropped, unless another still needs it", async () => {
    const { queue, started } = harness();
    const [first, second] = [new AbortController(), new AbortController()];
    const a = queue.read(month, { background: true, signal: first.signal });
    const b = queue.read(recent, { background: true, signal: second.signal });
    first.abort(new Error("dropped"));
    await expect(a).rejects.toThrow("dropped");
    await tick();
    expect(started[0]!.cancelled).toBe(false);
    second.abort(new Error("dropped"));
    await expect(b).rejects.toThrow("dropped");
    await tick();
    expect(started[0]!.cancelled).toBe(true);
    await tick();
    expect(started).toHaveLength(1);
  });

  it("discards results from before a settings change and scans again", async () => {
    const { queue, started } = harness();
    const visible = queue.read(recent);
    const change = queue.exclusive(() => { queue.clear(); return "saved"; });
    expect(await change).toBe("saved");
    expect(started[0]!.cancelled).toBe(true);
    await tick();
    expect(started).toHaveLength(2);
    started[1]!.finish("new prices");
    await visible;
    expect(queue.find(recent)?.data).toBe("new prices");
  });

  it("answers a waiting view with the settings saved while it waited", async () => {
    let cursor = "off";
    const { queue, started } = harness(60_000, () => cursor);
    const visible = queue.read(recent);
    await queue.exclusive(() => { cursor = "on"; queue.clear(); });
    await tick();
    started[1]!.finish("with cursor");
    await visible;
    expect(started).toHaveLength(2);
    expect(queue.find(recent)?.data).toBe("with cursor");
    cursor = "off";
    expect(queue.find(recent)).toBeUndefined();
  });

  it("reports a failed scan to the view that asked and keeps serving others", async () => {
    const { queue, started } = harness();
    const failing = queue.read(recent);
    const other = queue.read(month);
    started[0]!.fail(new Error("disk"));
    await expect(failing).rejects.toThrow("disk");
    await tick();
    started[1]!.finish();
    await other;
  });

  it("does not reuse an expired scan", async () => {
    const { queue, started } = harness(0);
    const first = queue.read(recent);
    started[0]!.finish();
    await first;
    expect(queue.find(recent)).toBeUndefined();
    void queue.read(recent);
    expect(started).toHaveLength(2);
  });
});
