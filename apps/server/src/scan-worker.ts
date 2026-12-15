import { parentPort, workerData } from "node:worker_threads";
import { scanUsageSources, type UsageSourceScanOptions } from "@repospend/core";

// One bounded job per worker so transcript objects can be released on exit.
if (parentPort)
  parentPort.postMessage(
    scanUsageSources(workerData as UsageSourceScanOptions),
  );
