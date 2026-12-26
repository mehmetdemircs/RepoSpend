import { availableParallelism } from "node:os";
import { parentPort, Worker, workerData } from "node:worker_threads";
import { cacheCodexSessions, scanAllUsageSources, type UsageSourceScanOptions } from "@repospend/core";

const job = workerData as { options: UsageSourceScanOptions } | { codexFiles: string[] };

/** A first scan can meet thousands of transcripts. Helpers only fill the parse cache; the scan reads whatever they miss. */
async function parseInHelpers(files: string[]): Promise<void> {
  const helpers = Math.min(4, availableParallelism() - 1, Math.floor(files.length / 4));
  if (helpers < 2) return;
  await Promise.all(Array.from({ length: helpers }, (_, index) => new Promise<void>((resolve) => {
    // Files arrive largest first, so dealing them out in turn balances the work.
    const worker = new Worker(new URL(import.meta.url), { workerData: { codexFiles: files.filter((_file, position) => position % helpers === index) } });
    worker.once("error", () => resolve());
    worker.once("exit", () => resolve());
  })));
}

// One bounded job per worker so transcript objects can be released on exit.
if ("codexFiles" in job) await cacheCodexSessions(job.codexFiles);
else parentPort?.postMessage(await scanAllUsageSources(job.options, parseInHelpers));
