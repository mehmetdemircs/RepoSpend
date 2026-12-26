import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";

// Stopping a worker skips its own cleanup. Each scan gets a private temporary folder, so whatever it leaves behind,
// such as a copied SQLite database, is removed from here.
const folders = new Set<string>();
process.once("exit", () => folders.forEach(remove));

function remove(folder: string): void {
  try {
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // Best effort: a failed cleanup must not fail the scan.
  }
  folders.delete(folder);
}

/** Undefined when the temporary folder is not writable: sources that need no copy still scan. */
function privateFolder(): string | undefined {
  try {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-scan-"));
    folders.add(folder);
    return folder;
  } catch {
    return undefined;
  }
}

/** Runs one worker per job. `done` settles once every worker has stopped and its files are gone, and `cancel` makes it reject then. */
export function runWorkers<T>(file: URL, jobs: unknown[]): { done: Promise<T[]>; cancel: () => void } {
  const folder = privateFolder();
  // Helper workers inherit this environment.
  const env = { ...process.env, ...(folder ? { TMPDIR: folder, TEMP: folder, TMP: folder } : {}) };
  const workers = jobs.map((workerData) => new Worker(file, { workerData, env }));
  const exits = workers.map((worker) => new Promise<number>((resolve) => worker.once("exit", resolve)));
  const removed = Promise.all(exits).then(() => { if (folder) remove(folder); });
  const results = workers.map((worker, index) => new Promise<T>((resolve, reject) => {
    worker.once("message", resolve);
    worker.once("error", reject);
    void exits[index]!.then((code) => reject(new Error(`Scan worker exited before reporting (${code})`)));
  }));
  const cancel = () => workers.forEach((worker) => void worker.terminate());
  // Every result is in, or one failure failed the scan. Either way the workers have nothing left to do.
  const done = Promise.all(results).finally(async () => {
    cancel();
    await removed;
  });
  return { cancel, done };
}
