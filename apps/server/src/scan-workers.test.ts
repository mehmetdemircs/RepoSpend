import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runWorkers } from "./scan-workers.js";

let temp: string;
beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-workers-test-"));
  for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, temp);
  // Each worker, and a helper it starts, leaves a private copy and then does what its job says.
  fs.writeFileSync(path.join(temp, "worker.mjs"), `
    import fs from "node:fs"; import os from "node:os"; import path from "node:path";
    import { parentPort, Worker, workerData } from "node:worker_threads";
    fs.writeFileSync(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "repospend-sqlite-")), "copy"), "private");
    if (workerData === "helper") fs.writeFileSync(${JSON.stringify(path.join(temp, "helper-ready"))}, "");
    if (workerData === "block") { new Worker(new URL(import.meta.url), { workerData: "helper" }); }
    if (workerData === "fail") throw new Error("broken");
    if (workerData === "block" || workerData === "helper") setInterval(() => {}, 1000);
    else parentPort.postMessage(workerData);
  `);
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(temp, { recursive: true, force: true });
});
const run = (...jobs: string[]) => runWorkers<string>(pathToFileURL(path.join(temp, "worker.mjs")), jobs);
const left = () => fs.readdirSync(temp).filter((name) => name.startsWith("repospend-"));

it("removes the private copies of a stopped scan, including those of its helpers", async () => {
  const { done, cancel } = run("block", "block");
  const stopped = expect(done).rejects.toThrow("exited before reporting");
  await vi.waitFor(() => expect(fs.existsSync(path.join(temp, "helper-ready"))).toBe(true), 5_000);
  // Everything is inside one folder that belongs to this scan.
  expect(left()).toEqual([expect.stringMatching(/^repospend-scan-/)]);
  cancel();
  await stopped;
  expect(left()).toEqual([]);
});

it("returns results in job order and cleans up after a finished scan", async () => {
  expect(await run("a", "b").done).toEqual(["a", "b"]);
  // Nothing is left by the time the result is used, so a process that exits next leaves nothing behind.
  expect(left()).toEqual([]);
});

it("stops the other workers when one fails", async () => {
  await expect(run("block", "fail").done).rejects.toThrow("broken");
  expect(left()).toEqual([]);
});
