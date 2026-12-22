import { Worker } from "node:worker_threads";
import fs from "node:fs";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildEfficiency, buildCostAnalysis, buildDashboardSnapshot, clearRepoSpendCache, commitScanTargets, configPath, currentPricing, defaultPricing, filterUsage, isDashboardVisibleSession, loadConfig, loadConfigWithWarnings, loadPricingTable, lowerBound, pricingContextRules, pricingOverrides, repospendHome, resolvePricingPath, saveConfig, savePricingTable, scanUsageSources, toCsv, toJson, upperBound, type CommitInput, type PricingTable } from "@repospend/core";
import type { CostAnalysisResponse, DashboardSnapshot, NormalizedUsage, UsageFilters } from "@repospend/types";
import { readCommitInput } from "./git-commits.js";

import { displaySessions, type DashboardReadOptions, type AnalysisReadOptions } from "./dashboard-query.js";
export { displaySessions, parseFilters, parseDashboardOptions, parseAnalysisOptions, type DashboardReadOptions, type AnalysisReadOptions } from "./dashboard-query.js";

export type DashboardData = DashboardSnapshot;

interface RawUsageData {
  sources: ReturnType<typeof scanUsageSources>["sources"];
  sourceStats: ReturnType<typeof scanUsageSources>["sourceStats"];
  sessions: NormalizedUsage[];
  /** Table the scan priced with; reused when date filters reprice partial sessions. */
  pricing: PricingTable;
}

const scanCacheTtlMs = 60_000;
// A few entries so the dashboard and analysis (two-week lookback) windows don't evict each other.
const scanCacheLimit = 4;
const scanCache = new Map<string, { expiresAt: number; data: RawUsageData }>();
const commitCacheTtlMs = 60_000;
let commitCache: { key: string; expiresAt: number; data: CommitInput } | undefined;
const commitWindowHours = 24;
const weekMs = 7 * 24 * 60 * 60 * 1000;
let warmScanInFlight = false;
let warmScanChild: ChildProcess | undefined;
const warmedScanKeys = new Set<string>();

// Derived views are memoized per scan snapshot: a rescan, expiry, settings change or cache clear
// replaces the snapshot object, so stale results become unreachable with it.
const derivedLimit = 6;
const derived = new WeakMap<RawUsageData, Map<string, unknown>>();
function memoized<T>(raw: RawUsageData, key: unknown[], build: () => T): T {
  const id = JSON.stringify(key);
  let entries = derived.get(raw);
  if (!entries) derived.set(raw, entries = new Map());
  if (entries.has(id)) return entries.get(id) as T;
  const value = build();
  entries.set(id, value);
  while (entries.size > derivedLimit) entries.delete(entries.keys().next().value as string);
  return value;
}

export function readDashboardData(filters: UsageFilters = {}, options: DashboardReadOptions = {}): DashboardData {
  const raw = readRawUsageData(filters);
  return memoized(raw, ["dashboard", filters, Boolean(options.splitSourceApps)], () =>
    buildDashboardSnapshot({ ...raw, sessions: displaySessions(raw.sessions, options), filters }));
}

/** Local recalculation for the Cost lab view. Never writes; git is read only for repos found in scanned sessions. */
export async function readCostAnalysis(filters: UsageFilters = {}, options: AnalysisReadOptions = { pricingMode: "current" }, now = new Date()): Promise<CostAnalysisResponse> {
  const {weekEndMs, lookbackFrom, scanFilters} = analysisWindow(filters, now);
  // Only the scan snapshot needs serialization. Git may take seconds and is read-only.
  const {raw, pricing} = await withLocalData(()=>({
    raw: readRawUsageData(scanFilters),
    pricing: loadPricingTable(resolvePricingPath(loadConfig())),
  }), scanFilters);
  // Same app labels as the dashboard, so a selected surface (e.g. "Codex on Terminal") matches here too.
  const displayed = displaySessions(raw.sessions, options);
  const sessions = filterUsage(displayed, filters, pricing).filter(isDashboardVisibleSession);
  const weeklySessions = filterUsage(displayed, { ...filters, from: lookbackFrom, to: new Date(weekEndMs).toISOString() }, pricing).filter(isDashboardVisibleSession);
  return buildCostAnalysis({
    sessions,
    weeklySessions,
    pricing,
    pricingMode: options.pricingMode,
    ...(options.whatIfModel ? { whatIf: { targetModel: options.whatIfModel, compare: options.compare ?? [], replayModels: options.whatIfFrom ?? [] } } : {}),
    weekEndMs,
    commits: await readCommitsCached(sessions),
    now,
  });
}

let commitGeneration=0;
async function readCommitsCached(sessions: NormalizedUsage[]): Promise<CommitInput> {
  const targets = commitScanTargets(sessions);
  const key = JSON.stringify([targets.repos.map((repo) => repo.repoRoot), targets.sinceMs, targets.untilMs]);
  if (commitCache?.key === key && commitCache.expiresAt > Date.now()) return commitCache.data;
  const generation=commitGeneration;
  const data = await readCommitInput(targets, commitWindowHours);
  if (generation===commitGeneration) commitCache = { key, data, expiresAt: Date.now() + commitCacheTtlMs };
  return data;
}

// Reuse the latest local source discovery. Opening Capacity must never start a transcript scan.
export function capacitySources() {
  const latest = Array.from(scanCache.values()).at(-1);
  return {
    copilotDetected: latest?.data.sourceStats.some(source => source.sourceId === "copilot" && source.detectedBeforeDateFilter) ?? false,
    cursorEnabled: loadConfigWithWarnings().config.experimentalSources?.cursor === true,
  };
}

export function clearScanCache(): void {
  scanCache.clear();
  commitGeneration++;
  commitCache = undefined;
  warmScanInFlight = false;
  warmScanChild?.kill();
  warmScanChild = undefined;
  warmedScanKeys.clear();
}

function analysisWindow(filters: UsageFilters, now: Date) {
  const weekEndMs = (filters.to ? upperBound(filters.to) : undefined) ?? now.getTime();
  const lookbackFrom = new Date(weekEndMs - 2 * weekMs).toISOString();
  const filterFromMs = filters.from ? lowerBound(filters.from) : undefined;
  const scanFilters: UsageFilters = { ...filters };
  if (filters.from && filterFromMs !== undefined && filterFromMs > weekEndMs - 2 * weekMs) scanFilters.from = lookbackFrom;
  return {weekEndMs, lookbackFrom, scanFilters};
}

type ScanOptions = Parameters<typeof scanUsageSources>[0];
type ScanResult = ReturnType<typeof scanUsageSources>;
const workerFile = new URL("./scan-worker.js", import.meta.url);

function scanPart(options: ScanOptions): Promise<ScanResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile, { workerData: options });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", code => reject(new Error(`Scan worker exited before reporting (${code})`)));
  });
}

// Serialize window changes and local settings mutations. Identical queued reads
// hit the same completed scan. The HTTP event loop stays free for quota reads.
let pending = Promise.resolve();
export function withLocalData<T>(action: () => T | Promise<T>, filters?: UsageFilters): Promise<T> {
  const job = pending.then(async () => {
    if (filters && fs.existsSync(workerFile)) await prepareScan(filters);
    return action();
  });
  pending = job.then(() => {}, () => {});
  return job;
}

async function prepareScan(filters: UsageFilters) {
  const {config, warnings} = loadConfigWithWarnings();
  const key = scanCacheKey({cwd: runtimeCwd(), filters, cursorEnabled: config.experimentalSources?.cursor === true});
  if ((scanCache.get(key)?.expiresAt ?? 0) > Date.now()) return;
  const pricing = loadPricingTable(resolvePricingPath(config));
  const scanWindow = scanWindowFromFilters(filters);
  const options = {config, pricing, ...(scanWindow ? {scanWindow} : {})};
  // Avoid doubling peak memory for unbounded history. Preserve adapter order.
  const jobs = scanWindow?.fromMs
    ? [scanPart({...options, partition:"codex"}), scanPart({...options, partition:"other"})]
    : [scanPart(options)];
  const results = await Promise.allSettled(jobs);
  const parts = results.map(r => {
    if (r.status === "rejected") throw r.reason;
    return r.value;
  });
  rememberScan(key, {
    pricing,
    sessions: parts.flatMap(part => part.sessions),
    sourceStats: parts.flatMap(part => part.sourceStats),
    sources: parts.flatMap(part => part.sources).map(source => ({...source, warnings:[...source.warnings, ...warnings]})),
  });
}

function readRawUsageData(filters: UsageFilters = {}): RawUsageData {
  const cwd = runtimeCwd();
  const { config, warnings: configWarnings } = loadConfigWithWarnings();
  const cacheKey = scanCacheKey({ cwd, filters, cursorEnabled: config.experimentalSources?.cursor === true });
  const cached = scanCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const pricing = loadPricingTable(resolvePricingPath(config));
  const scanWindow = scanWindowFromFilters(filters);
  const scan = scanUsageSources({
    config,
    pricing,
    ...(scanWindow ? { scanWindow } : {}),
  });
  const data = {
    sources: scan.sources.map((source) => ({ ...source, warnings: [...source.warnings, ...configWarnings] })),
    sourceStats: scan.sourceStats,
    sessions: scan.sessions,
    pricing,
  };
  return rememberScan(cacheKey, data);
}

function rememberScan(cacheKey: string, data: RawUsageData) {
  scanCache.delete(cacheKey);
  scanCache.set(cacheKey, { data, expiresAt: Date.now() + scanCacheTtlMs });
  while (scanCache.size > scanCacheLimit) scanCache.delete(scanCache.keys().next().value as string);
  return data;
}

export function warmDashboardCache(filters: UsageFilters = {}, options: DashboardReadOptions = {}): { started: boolean; key: string; reason?: string } {
  const cwd = runtimeCwd();
  const config = loadConfig();
  const key = scanCacheKey({ cwd, filters, cursorEnabled: config.experimentalSources?.cursor === true });
  if (scanCache.has(key) || warmedScanKeys.has(key)) return { started: false, key, reason: "already_warm" };
  if (warmScanInFlight) return { started: false, key, reason: "warm_scan_in_flight" };

  warmScanInFlight = true;
  let child: ChildProcess;
  try {
    child = spawn(process.execPath, [...process.execArgv, cliEntryPath(), "__warm-cache", ...warmCacheArgs(filters, options)], {
      detached: true,
      env: process.env,
      stdio: "ignore",
    });
  } catch (error) {
    warmScanInFlight = false;
    return { started: false, key, reason: error instanceof Error ? error.message : String(error) };
  }
  warmScanChild = child;
  child.once("error", () => {
    warmScanInFlight = false;
    if (warmScanChild === child) warmScanChild = undefined;
  });
  child.once("exit", (code) => {
    warmScanInFlight = false;
    if (warmScanChild === child) warmScanChild = undefined;
    if (code === 0) warmedScanKeys.add(key);
  });
  child.unref();

  return { started: true, key };
}

export function readPricingData(): { path: string; models: PricingTable; defaults: PricingTable; contextRules: ReturnType<typeof pricingContextRules> } {
  const config = loadConfig();
  const pricingPath = resolvePricingPath(config);
  return {
    path: pricingPath,
    // Settings shows the rates in effect today, including scheduled bundled changes that have started.
    models: currentPricing(loadPricingTable(pricingPath)),
    defaults: currentPricing(defaultPricing),
    contextRules: pricingContextRules(),
  };
}

export function readConfigData(): { path: string; config: ReturnType<typeof loadConfig> } {
  return {
    path: configPath(),
    config: loadConfig(),
  };
}

export function writeConfigData(nextConfig: ReturnType<typeof loadConfig>): { path: string; config: ReturnType<typeof loadConfig> } {
  const saved = saveConfig(nextConfig);
  clearScanCache();
  return {
    path: configPath(),
    config: saved,
  };
}

export function writePricingData(models: PricingTable): { path: string; models: PricingTable; defaults: PricingTable; contextRules: ReturnType<typeof pricingContextRules> } {
  const config = loadConfig();
  const pricingPath = resolvePricingPath(config);
  savePricingTable(pricingPath, pricingOverrides(models));
  clearScanCache();
  return readPricingData();
}

export function clearRepoSpendLocalData(): { path: string; removed: boolean } {
  const target = repospendHome();
  const removed = fs.existsSync(target);
  fs.rmSync(target, { recursive: true, force: true });
  clearScanCache();
  return { path: target, removed };
}

export function clearRepoSpendParseCache(): { path: string; removed: boolean } {
  const result = clearRepoSpendCache();
  clearScanCache();
  return result;
}

export function exportJson(filters: UsageFilters = {}, options: DashboardReadOptions = {}): string {
  return toJson(readDashboardData(filters, options).sessions);
}

export function exportCsv(filters: UsageFilters = {}, options: DashboardReadOptions = {}): string {
  return toCsv(readDashboardData(filters, options).sessions);
}

function scanWindowFromFilters(filters: UsageFilters) {
  const fromMs = filters.from ? lowerBound(filters.from) : undefined;
  const toMs = filters.to ? upperBound(filters.to) : undefined;
  const scanWindow: { fromMs?: number; toMs?: number } = {};
  if (fromMs !== undefined) scanWindow.fromMs = fromMs;
  if (toMs !== undefined) scanWindow.toMs = toMs;
  return scanWindow.fromMs === undefined && scanWindow.toMs === undefined ? undefined : scanWindow;
}

function scanCacheKey({ cwd, filters, cursorEnabled }: { cwd: string; filters: UsageFilters; cursorEnabled: boolean }): string {
  return JSON.stringify({
    cwd,
    from: filters.from ?? "",
    to: filters.to ?? "",
    cursor: cursorEnabled,
  });
}

function warmCacheArgs(filters: UsageFilters, options: DashboardReadOptions): string[] {
  const args: string[] = [];
  if (filters.from) args.push("--from", filters.from);
  if (filters.to) args.push("--to", filters.to);
  if (options.splitSourceApps) args.push("--splitSourceApps");
  return args;
}

function cliEntryPath(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const sourceCli = path.join(currentDir, "cli.ts");
  if (fs.existsSync(sourceCli)) return sourceCli;
  return path.join(currentDir, "cli.js");
}

function runtimeCwd(): string {
  return process.env.INIT_CWD || process.cwd();
}

export function readEfficiency(filters: UsageFilters, options: DashboardReadOptions) {
  const raw = readRawUsageData(filters);
  return memoized(raw, ["efficiency", filters, Boolean(options.splitSourceApps)], () => buildEfficiencyFor(raw, filters, options));
}

function buildEfficiencyFor(raw: RawUsageData, filters: UsageFilters, options: DashboardReadOptions) {
  // Preserve adjacency across model and time filters without mutating the shared scan cache.
  const indexed = displaySessions(raw.sessions, options).map(session => ({
    ...session,
    pricingRequests: session.pricingRequests?.map((request,index)=>({...request,ordinal:request.ordinal ?? index})),
  }));
  const sessions = filterUsage(indexed, filters, raw.pricing).filter(isDashboardVisibleSession);
  return buildEfficiency(sessions, raw.pricing);
}
