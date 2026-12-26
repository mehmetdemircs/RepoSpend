import fs from "node:fs";
import { buildEfficiency, buildCostAnalysis, buildDashboardSnapshot, clearRepoSpendCache, claudeServiceTier, codexSessionWarnings, commitScanTargets, configPath, countParseIssues, currentPricing, defaultPricing, filterUsage, isDashboardVisibleSession, loadConfig, loadConfigWithWarnings, loadPricingTable, lowerBound, pricingContextRules, pricingOverrides, repospendHome, resolvePricingPath, saveConfig, savePricingTable, scanAllUsageSources, scanUsageSources, toCsv, toJson, upperBound, type CommitInput, type PricingTable } from "@repospend/core";
import type { CostAnalysisResponse, DashboardSnapshot, NormalizedUsage, UsageFilters } from "@repospend/types";
import { readCommitInput } from "./git-commits.js";
import { createScanQueue, type ScanPriority, type ScanRun, type ScanWindow } from "./scan-queue.js";
import { runWorkers } from "./scan-workers.js";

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
const commitCacheTtlMs = 60_000;
let commitCache: { key: string; expiresAt: number; data: CommitInput } | undefined;
const commitWindowHours = 24;
const weekMs = 7 * 24 * 60 * 60 * 1000;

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

export function readDashboardData(filters: UsageFilters = {}, options: DashboardReadOptions = {}, raw = readRawUsageData(filters)): DashboardData {
  return memoized(raw, ["dashboard", filters, Boolean(options.splitSourceApps)], () =>
    buildDashboardSnapshot({ ...raw, sessions: displaySessions(raw.sessions, options), filters }));
}

/** Local recalculation for the Cost lab view. Never writes; git is read only for repos found in scanned sessions. */
export async function readCostAnalysis(filters: UsageFilters = {}, options: AnalysisReadOptions = { pricingMode: "current" }, now = new Date(), priority?: ScanPriority): Promise<CostAnalysisResponse> {
  const {weekEndMs, lookbackFrom, scanFilters} = analysisWindow(filters, now);
  // Only the scan snapshot needs serialization. Git may take seconds and is read-only.
  const raw = await withLocalData((data) => data, scanFilters, priority);
  const { pricing } = raw;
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
    commits: await readCommitsCached(sessions, priority?.signal),
    now,
  });
}

let commitGeneration=0;
async function readCommitsCached(sessions: NormalizedUsage[], signal?: AbortSignal): Promise<CommitInput> {
  const targets = commitScanTargets(sessions);
  const key = JSON.stringify([targets.repos.map((repo) => repo.repoRoot), targets.sinceMs, targets.untilMs]);
  if (commitCache?.key === key && commitCache.expiresAt > Date.now()) return commitCache.data;
  const generation=commitGeneration;
  const data = await readCommitInput(targets, commitWindowHours, signal);
  // Git was stopped partway, so nothing here is worth keeping.
  signal?.throwIfAborted();
  if (generation===commitGeneration) commitCache = { key, data, expiresAt: Date.now() + commitCacheTtlMs };
  return data;
}

// Reuse the latest local source discovery. Opening Capacity must never start a transcript scan.
export function capacitySources() {
  const latest = scans.latest();
  return {
    copilotDetected: latest?.sourceStats.some(source => source.sourceId === "copilot" && source.detectedBeforeDateFilter) ?? false,
    cursorEnabled: loadConfigWithWarnings().config.experimentalSources?.cursor === true,
  };
}

export function clearScanCache(): void {
  scans.clear();
  commitGeneration++;
  commitCache = undefined;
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
const scans = createScanQueue<RawUsageData>(startScan, scanScope, scanCacheTtlMs, scanCacheLimit);

/** Scan in workers, so the HTTP event loop stays free for quota reads. */
function startScan(window: ScanWindow): ScanRun<RawUsageData> {
  const { config, warnings } = loadConfigWithWarnings();
  const pricing = loadPricingTable(resolvePricingPath(config));
  const options: ScanOptions = { config, pricing, ...(window.fromMs === undefined && window.toMs === undefined ? {} : { scanWindow: window }) };
  // Unbounded history uses one worker to avoid doubling peak memory. Adapter order is preserved.
  const jobs = window.fromMs === undefined ? [options] : [{ ...options, partition: "codex" }, { ...options, partition: "other" }];
  const { done, cancel } = fs.existsSync(workerFile)
    ? runWorkers<ScanResult>(workerFile, jobs.map((part) => ({ options: part })))
    : { done: scanAllUsageSources(options).then((result) => [result]), cancel: () => undefined };
  return { cancel, done: done.then((parts) => rawUsage(parts, pricing, warnings)) };
}

function rawUsage(parts: ScanResult[], pricing: PricingTable, configWarnings: string[]): RawUsageData {
  return {
    pricing,
    sessions: parts.flatMap((part) => part.sessions),
    sourceStats: parts.flatMap((part) => part.sourceStats),
    sources: parts.flatMap((part) => part.sources).map((source) => ({ ...source, warnings: [...source.warnings, ...configWarnings] })),
  };
}

/** Run a read on a fresh scan of its window. The scan is passed along, so a settings change in between cannot drop it. */
export async function withLocalData<T>(action: (raw: RawUsageData) => T | Promise<T>, filters: UsageFilters, priority?: ScanPriority): Promise<T> {
  const window = scanWindowFromFilters(filters);
  return action(narrowScan(await scans.read(window, priority), window));
}

/** A view opened a report while it was being prepared: its read stops giving way to other views. */
export function promoteRead(priority: ScanPriority): void {
  scans.promote(priority);
}

/** Run a settings or cache change with no scan in progress. */
export function changeLocalData<T>(action: () => T | Promise<T>): Promise<T> {
  return scans.exclusive(action);
}

/** Direct callers outside withLocalData scan on their own. Compressed Codex transcripts need the asynchronous scan above. */
function readRawUsageData(filters: UsageFilters = {}): RawUsageData {
  const window = scanWindowFromFilters(filters);
  const { config, warnings } = loadConfigWithWarnings();
  const pricing = loadPricingTable(resolvePricingPath(config));
  return narrowScan(rawUsage([scanUsageSources({ config, pricing, scanWindow: window })], pricing, warnings), window);
}

/**
 * The sessions and source counts of one window. Every scan passes through here, so a report reads the same whether its
 * window was scanned on its own or cut from a wider scan.
 */
function narrowScan(raw: RawUsageData, window: ScanWindow): RawUsageData {
  if (window.fromMs === undefined && window.toMs === undefined) return raw;
  return memoized(raw, ["window", window.fromMs, window.toMs], () => {
    const sessions = raw.sessions.filter((session) => {
      const start = Date.parse(session.startedAt ?? session.endedAt ?? "");
      const end = Date.parse(session.endedAt ?? session.startedAt ?? "");
      // A file that failed before its first date belongs to the window it was last written in.
      const written = Number.isNaN(start) || Number.isNaN(end) ? modifiedMs(session.sourcePath) : undefined;
      return !((written ?? end) < (window.fromMs ?? -Infinity)) && !((written ?? start) > (window.toMs ?? Infinity));
    });
    const claudeTier = { serviceTier: undefined, serviceTierSource: undefined, serviceTierConfidence: undefined, serviceTierDetail: undefined, ...claudeServiceTier(sessions) };
    const wideWarnings = new Set(codexSessionWarnings(raw.sessions));
    return {
      ...raw,
      sessions,
      sources: raw.sources.map((source) => (source.id === "codex" ? { ...source, warnings: [...source.warnings.filter((warning) => !wideWarnings.has(warning)), ...codexSessionWarnings(sessions)] } : source.id === "claude" ? { ...source, ...claudeTier } : source)),
      sourceStats: raw.sourceStats.map((source) => {
        const own = sessions.filter((session) => session.sourceClient === source.sourceId);
        const counts = { sessionsImported: own.length, ...countParseIssues(source.sourceId, own) };
        return source.sourceId === "claude" ? { ...source, ...counts, ...claudeTier } : { ...source, ...counts };
      }),
    };
  });
}

function modifiedMs(filePath: string): number | undefined {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return undefined;
  }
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

export function exportJson(filters: UsageFilters = {}, options: DashboardReadOptions = {}, raw?: RawUsageData): string {
  return toJson(readDashboardData(filters, options, raw).sessions);
}

export function exportCsv(filters: UsageFilters = {}, options: DashboardReadOptions = {}, raw?: RawUsageData): string {
  return toCsv(readDashboardData(filters, options, raw).sessions);
}

function scanWindowFromFilters(filters: UsageFilters): ScanWindow {
  const fromMs = filters.from ? lowerBound(filters.from) : undefined;
  const toMs = filters.to ? upperBound(filters.to) : undefined;
  return { ...(fromMs === undefined ? {} : { fromMs }), ...(toMs === undefined ? {} : { toMs }) };
}

function scanScope(): string {
  return JSON.stringify([runtimeCwd(), loadConfigWithWarnings().config.experimentalSources?.cursor === true]);
}

function runtimeCwd(): string {
  return process.env.INIT_CWD || process.cwd();
}

export function readEfficiency(filters: UsageFilters, options: DashboardReadOptions, raw = readRawUsageData(filters)) {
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
