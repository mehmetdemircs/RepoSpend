import { afterEach, expect, it, vi } from "vitest";
import type { ScanPriority } from "./scan-queue.js";

// The real queue with scans that finish on demand, so the order of requests decides, not their speed.
const scans = vi.hoisted(() => ({ started: [] as Array<{ from: number | undefined; cancelled: boolean; finish: () => void }> }));
vi.mock("./data.js", async (importOriginal) => {
  const { createScanQueue } = await import("./scan-queue.js");
  const queue = createScanQueue<string>((window) => {
    let settle!: () => void;
    const done = new Promise<string>((resolve) => { settle = () => resolve("report"); });
    const scan = { from: window.fromMs, cancelled: false, finish: settle };
    scans.started.push(scan);
    return { done, cancel: () => { scan.cancelled = true; settle(); } };
  }, () => "scope", 0, 1, 0);
  return {
    ...await importOriginal<typeof import("./data.js")>(),
    readCostAnalysis: (filters: { from?: string }, _options: unknown, _now: Date, priority: ScanPriority) => queue.read({ fromMs: Date.parse(filters.from!) }, priority),
    promoteRead: (priority: ScanPriority) => queue.promote(priority),
  };
});
const { createServer } = await import("./server.js");

afterEach(() => { vi.useRealTimers(); scans.started.length = 0; });
const headers = { host: "localhost:2005", origin: "http://localhost:2005" };
const turn = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Whether another tab's wider view stops the prepared report's scan. */
async function givesWay(steps: (app: ReturnType<typeof createServer>, prepare: () => void) => Promise<void>): Promise<boolean> {
  const app = createServer({ serveWeb: false });
  const reads: Array<Promise<unknown>> = [];
  await steps(app, () => { reads.push(app.inject({ url: "/api/analysis?from=2026-12-10", headers: { ...headers, "x-repospend-priority": "background", "x-repospend-report": "r1" } }).then(String)); });
  await turn();
  reads.push(app.inject({ url: "/api/analysis?from=2026-11-01", headers }).then(String));
  await turn();
  const stopped = scans.started[0]!.cancelled;
  for (let n = 0; n < scans.started.length; n += 1) { scans.started[n]!.finish(); await turn(); }
  await Promise.all(reads);
  await app.close();
  return stopped;
}
const open = (app: ReturnType<typeof createServer>, report = "r1") => app.inject({ method: "POST", url: "/api/reports/opened", headers: { ...headers, "x-repospend-report": report } });

it("keeps an opened report's scan whichever of its two requests arrives first", async () => {
  expect(await givesWay(async (_app, prepare) => prepare())).toBe(true);
  scans.started.length = 0;
  expect(await givesWay(async (app, prepare) => { prepare(); await turn(); await open(app); })).toBe(false);
  scans.started.length = 0;
  expect(await givesWay(async (app, prepare) => { expect((await open(app)).statusCode).toBe(204); prepare(); })).toBe(false);
  scans.started.length = 0;
  // Used once: the same ID prepares as usual afterwards.
  expect(await givesWay(async (_app, prepare) => prepare())).toBe(true);
});

it("forgets early openings after a minute and beyond a small number, and ignores oversized IDs", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  expect(await givesWay(async (app, prepare) => { await open(app); vi.setSystemTime(Date.now() + 60_001); prepare(); })).toBe(true);
  scans.started.length = 0;
  expect(await givesWay(async (app, prepare) => { await open(app); for (let n = 0; n < 32; n += 1) await open(app, `other-${n}`); prepare(); })).toBe(true);
  scans.started.length = 0;
  expect(await givesWay(async (app, prepare) => { await open(app); for (let n = 0; n < 40; n += 1) await open(app, "x".repeat(65)); prepare(); })).toBe(false);
});
