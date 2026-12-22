import { efficiency } from "./efficiency-report.js";
import type {
  AnalysisCost,
  AnalysisGranularity,
  AnalysisPricingMode,
  CacheInsightRow,
  CacheInsights,
  CommitAttribution,
  CommitSpendRow,
  CoverageCounts,
  CostAnalysisResponse,
  HistoricalPricingComparison,
  NormalizedUsage,
  PricingCoverageReport,
  PricingCoverageRow,
  PricingCoverageStatus,
  PricingRequest,
  TaskCostRow,
  TaskCostSummary,
  WeeklyChange,
  WeeklyDriverRow,
  WhatIfResult,
  WhatIfRow,
} from "@repospend/types";
import { hasTokenSplit, isPartlyPriced, isUsableModelPricing, requestTokens, resolvePricingForModel } from "@repospend/types";
import { timedRequests, timestamp } from "./filters.js";
import { calculateRequestCosts, currentPricing, type PricingTable, type RequestCostOptions } from "./pricing.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const UNKNOWN_MODEL = "unknown-model";

export interface GitCommit {
  sha: string;
  committedAtMs: number;
  subject: string;
}

export interface CommitInput {
  /** Commits keyed by session repoRoot. Repos missing from the map were not read. */
  byRepo: Map<string, GitCommit[]>;
  reposConsidered: number;
  reposSkipped: number;
  windowHours?: number;
}

export interface CostAnalysisInput {
  /** Sessions after dashboard filters and visibility rules. */
  sessions: NormalizedUsage[];
  /** Same filters with a two-week lookback ending at weekEndMs; defaults to sessions. */
  weeklySessions?: NormalizedUsage[];
  pricing: PricingTable;
  pricingMode?: AnalysisPricingMode;
  whatIf?: { targetModel: string; compare?: string[]; replayModels?: string[] };
  /** End of the "current" week. Defaults to now. */
  weekEndMs?: number;
  commits?: CommitInput;
  now?: Date;
}

interface AnalysisItem {
  request: PricingRequest;
  session: NormalizedUsage;
  timeMs: number | undefined;
  granularity: AnalysisGranularity;
  totalTokens: number;
  /** False when the source left this aggregate unpriced on purpose (e.g. partial token breakdown); analysis must not price it either. */
  priceable: boolean;
}

interface PricedItems {
  costs: Array<number | undefined>;
  coverage: PricingCoverageStatus[];
  assumptions: string[];
}

export function buildCostAnalysis(input: CostAnalysisInput): CostAnalysisResponse {
  const mode = input.pricingMode ?? "current";
  const now = input.now ?? new Date();
  const pricing = input.pricing;
  const items = input.sessions.flatMap(sessionAnalysisItems);
  const current = priceItems(items, pricing, "current", now);
  const historical = priceItems(items, pricing, "historical", now);
  const priced = mode === "historical" ? historical : current;
  const costs = priced.costs;
  const weeklyItems = input.weeklySessions ? input.weeklySessions.flatMap(sessionAnalysisItems) : items;
  const weeklyPriced = input.weeklySessions ? priceItems(weeklyItems, pricing, mode, now) : priced;
  const whatIfModels = Object.entries(pricing)
    .filter(([model, row]) => !model.endsWith("-long-context") && isUsableModelPricing(row))
    .map(([model]) => model)
    .sort();

  return {
    generatedAt: now.toISOString(),
    pricingMode: mode,
    totals: {
      ...costTotals(items, costs),
      sessionCount: input.sessions.length,
      dashboardKnownCostUsd: round(input.sessions.reduce((sum, session) => sum + (session.estimatedCostUsd ?? 0), 0)),
    },
    granularity: granularityTotals(items),
    coverage: pricingCoverage(items, priced, currentPricing(pricing, now)),
    historical: historicalComparison(items, current.costs, historical.costs),
    whatIf: input.whatIf && whatIfModels.includes(input.whatIf.targetModel)
      ? simulateWhatIf(items, priced, pricing, mode, now, input.whatIf.targetModel, input.whatIf.replayModels ?? [])
      : undefined,
    comparisons: input.whatIf && whatIfModels.includes(input.whatIf.targetModel)
      ? [...new Set(input.whatIf.compare)].filter(id => id !== input.whatIf?.targetModel && whatIfModels.includes(id))
          .slice(0, 2).map(id => simulateWhatIf(items, priced, pricing, mode, now, id, input.whatIf?.replayModels ?? []))
      : [],
    whatIfModels,
    cache: cacheInsights(items, costs, pricing, mode, now),
    weekly: weeklyChange(input.weeklySessions ?? input.sessions, weeklyItems, weeklyPriced, input.weekEndMs ?? now.getTime()),
    tasks: taskCosts(input.sessions, items, costs),
    commits: attributeCommits(items, costs, input.commits),
  };
}

/** Expands a session into the finest priceable units it carries: requests, then per-model slices, then the whole session. */
export function sessionAnalysisItems(session: NormalizedUsage): AnalysisItem[] {
  const sessionTime = timestamp(session.startedAt);
  // Timestamps are never borrowed from the session: undated requests reprice at current rates (and are flagged)
  // in historical mode. timeMs falls back to the session start only for weekly and commit bucketing.
  const withSource = (request: PricingRequest): PricingRequest => ({ ...request, sourceClient: request.sourceClient ?? session.sourceClient });
  let items: AnalysisItem[];
  if (session.pricingRequests?.length) {
    items = session.pricingRequests.map((request) => ({
      request: withSource(request),
      session,
      timeMs: timestamp(request.timestamp) ?? sessionTime,
      granularity: "request",
      totalTokens: requestTokens(request),
      priceable: true,
    }));
  } else if (session.modelUsage?.length) {
    items = session.modelUsage.map((slice) => ({
      request: withSource(usageRequest(slice)),
      session,
      timeMs: sessionTime,
      granularity: "model_slice",
      totalTokens: slice.totalTokens,
      // One aggregate cannot say which of its requests had a rate, so partly priced ones stay unpriced here.
      priceable: slice.estimatedCostUsd !== undefined && !isPartlyPriced(slice),
    }));
  } else {
    items = [{ request: withSource(usageRequest(session)), session, timeMs: sessionTime, granularity: "session", totalTokens: session.totalTokens, priceable: session.estimatedCostUsd !== undefined && !isPartlyPriced(session) }];
  }
  // A total without an input/output split keeps its tokens but stays unpriced (a $0 estimate would be invented); units with no tokens at all are dropped.
  return items.flatMap((item) => hasTokenSplit(item.request) ? [item] : item.totalTokens > 0 ? [{ ...item, priceable: false }] : []);
}

function usageRequest(usage: Pick<PricingRequest, "model" | "inputTokens" | "cachedInputTokens" | "outputTokens" | "reasoningTokens" | "cacheCreationInputTokens" | "cacheCreationInputTokens5m" | "cacheCreationInputTokens1h" | "cacheCreationInputTokens30m" | "cacheCreationInputTokens12h">): PricingRequest {
  return {
    model: usage.model,
    inputTokens: usage.inputTokens,
    cachedInputTokens: usage.cachedInputTokens,
    outputTokens: usage.outputTokens,
    reasoningTokens: usage.reasoningTokens,
    cacheCreationInputTokens: usage.cacheCreationInputTokens,
    cacheCreationInputTokens5m: usage.cacheCreationInputTokens5m,
    cacheCreationInputTokens1h: usage.cacheCreationInputTokens1h,
    cacheCreationInputTokens30m: usage.cacheCreationInputTokens30m,
    cacheCreationInputTokens12h: usage.cacheCreationInputTokens12h,
  };
}

/** Prices each item; historical mode reprices with the rates in effect on the request's recorded date (undated requests use current rates). */
function priceItems(items: AnalysisItem[], pricing: PricingTable, mode: AnalysisPricingMode, now: Date, transform: (request: PricingRequest) => PricingRequest = (request) => request, options: RequestCostOptions = {}): PricedItems {
  // Only priceable items reach the engine, so its assumptions never describe usage that stays unpriced.
  const result = calculateRequestCosts(items.filter((item) => item.priceable).map((item) => transform(item.request)), pricing, { ...options, now, historical: mode === "historical" });
  let next = 0;
  const positions = items.map((item) => (item.priceable ? next++ : -1));
  return {
    costs: positions.map((position) => result.requestCosts[position]),
    coverage: positions.map((position) => result.requestCoverage[position] ?? "unknown"),
    assumptions: result.assumptions,
  };
}

function countCoverage(counts: CoverageCounts, status: PricingCoverageStatus | undefined): void {
  const key = status ?? "unknown";
  counts[key] = (counts[key] ?? 0) + 1;
}

function emptyCost(): AnalysisCost {
  return { knownCostUsd: 0, pricedRequests: 0, unpricedRequests: 0, totalTokens: 0 };
}

function addCost(target: AnalysisCost, item: AnalysisItem, cost: number | undefined): void {
  target.totalTokens += item.totalTokens;
  if (cost === undefined) target.unpricedRequests += 1;
  else {
    target.knownCostUsd += cost;
    target.pricedRequests += 1;
  }
}

function costTotals(items: AnalysisItem[], costs: Array<number | undefined>): AnalysisCost {
  const total = emptyCost();
  items.forEach((item, index) => addCost(total, item, costs[index]));
  return { ...total, knownCostUsd: round(total.knownCostUsd) };
}

function granularityTotals(items: AnalysisItem[]): CostAnalysisResponse["granularity"] {
  const result: CostAnalysisResponse["granularity"] = {
    request: { sessions: 0, totalTokens: 0 },
    model_slice: { sessions: 0, totalTokens: 0 },
    session: { sessions: 0, totalTokens: 0 },
  };
  const seen = new Set<NormalizedUsage>();
  for (const item of items) {
    result[item.granularity].totalTokens += item.totalTokens;
    const key = item.session;
    if (!seen.has(key)) {
      seen.add(key);
      result[item.granularity].sessions += 1;
    }
  }
  return result;
}

function modelKey(model: string | undefined): string {
  return model ?? UNKNOWN_MODEL;
}

function pricingCoverage(items: AnalysisItem[], priced: PricedItems, pricing: PricingTable): PricingCoverageReport {
  const rows = new Map<string, PricingCoverageRow>();
  const rowStatuses = new Map<string, Set<PricingCoverageStatus>>();
  const byStatus = Object.fromEntries((["exact", "inherited", "override", "partial", "unknown", "free"] as const).map((status) => [status, { models: 0, requests: 0, totalTokens: 0 }])) as PricingCoverageReport["byStatus"];
  items.forEach((item, index) => {
    const model = modelKey(item.request.model);
    const billing = item.request.sourceClient === "copilot" ? "copilot" : "direct";
    const key = `${billing}:${model}`;
    let row = rows.get(key);
    if (!row) {
      const resolution = item.request.model ? resolvePricingForModel(item.request.model, pricing) : undefined;
      row = {
        model,
        billing,
        status: "exact",
        pricedAs: billing === "direct" && resolution?.inherited ? resolution.sourceModel : undefined,
        requestCount: 0,
        unpricedRequests: 0,
        totalTokens: 0,
        knownCostUsd: 0,
      };
      rows.set(key, row);
      rowStatuses.set(key, new Set());
    }
    const requestStatus = priced.coverage[index] ?? "unknown";
    rowStatuses.get(key)?.add(requestStatus);
    if (priced.costs[index] === undefined) row.unpricedRequests += 1;
    row.requestCount += 1;
    row.totalTokens += item.totalTokens;
    row.knownCostUsd += priced.costs[index] ?? 0;
    byStatus[requestStatus].requests += 1;
    byStatus[requestStatus].totalTokens += item.totalTokens;
  });
  for (const [key, row] of rows) {
    row.status = rowCoverageStatus(rowStatuses.get(key) ?? new Set());
    if (row.status !== "mixed") byStatus[row.status].models += 1;
  }
  const totalTokens = items.reduce((sum, item) => sum + item.totalTokens, 0);
  return {
    rows: [...rows.values()].map((row) => ({ ...row, knownCostUsd: round(row.knownCostUsd) })).sort((a, b) => b.totalTokens - a.totalTokens),
    byStatus,
    pricedTokenShare: totalTokens ? (totalTokens - byStatus.unknown.totalTokens) / totalTokens : 0,
  };
}

/** A row is only as clean as its requests: one status wins outright, priced next to unpriced is mixed, and any assumed rate makes a fully priced row partial. */
function rowCoverageStatus(statuses: Set<PricingCoverageStatus>): PricingCoverageRow["status"] {
  if (statuses.size <= 1) return [...statuses][0] ?? "unknown";
  if (statuses.has("unknown")) return "mixed";
  if (statuses.has("partial")) return "partial";
  return statuses.has("override") ? "override" : statuses.has("inherited") ? "inherited" : statuses.has("exact") ? "exact" : "free";
}

function historicalComparison(items: AnalysisItem[], currentCosts: Array<number | undefined>, historicalCosts: Array<number | undefined>): HistoricalPricingComparison {
  const rows = new Map<string, { model: string; requests: number; currentCostUsd: number; historicalCostUsd: number }>();
  let currentCostUsd = 0;
  let historicalCostUsd = 0;
  let comparableRequests = 0;
  let undatedRequests = 0;
  items.forEach((item, index) => {
    const current = currentCosts[index];
    const historical = historicalCosts[index];
    if (item.request.timestamp === undefined && historical !== undefined) undatedRequests += 1;
    if (current === undefined || historical === undefined) return;
    comparableRequests += 1;
    currentCostUsd += current;
    historicalCostUsd += historical;
    const model = modelKey(item.request.model);
    const row = rows.get(model) ?? { model, requests: 0, currentCostUsd: 0, historicalCostUsd: 0 };
    row.requests += 1;
    row.currentCostUsd += current;
    row.historicalCostUsd += historical;
    rows.set(model, row);
  });
  return {
    currentCostUsd: round(currentCostUsd),
    historicalCostUsd: round(historicalCostUsd),
    comparableRequests,
    undatedRequests,
    rows: [...rows.values()]
      .map((row) => ({ ...row, currentCostUsd: round(row.currentCostUsd), historicalCostUsd: round(row.historicalCostUsd) }))
      .sort((a, b) => Math.abs(b.historicalCostUsd - b.currentCostUsd) - Math.abs(a.historicalCostUsd - a.currentCostUsd) || b.currentCostUsd - a.currentCostUsd),
  };
}

function simulateWhatIf(items: AnalysisItem[], priced: PricedItems, pricing: PricingTable, mode: AnalysisPricingMode, now: Date, targetModel: string, replayModels: string[]): WhatIfResult {
  const replaySet = new Set(replayModels);
  const replayed = items.flatMap((item, index) => (replaySet.size === 0 || replaySet.has(modelKey(item.request.model)) ? [{ item, index }] : []));
  // Token counts, cache shape, and whole-request size are kept, so long-context thresholds still apply to the target card.
  const simulated = priceItems(replayed.map(({ item }) => item), pricing, mode, now, (request) => ({ ...request, model: targetModel }), { replay: true });
  const baselineCoverage: CoverageCounts = {};
  const targetCoverage: CoverageCounts = {};
  const rows = new Map<string, WhatIfRow>();
  let actualCostUsd = 0;
  let simulatedCostUsd = 0;
  let comparableRequests = 0;
  let excludedRequests = 0;
  replayed.forEach(({ item, index }, position) => {
    const model = modelKey(item.request.model);
    const row = rows.get(model) ?? { model, requests: 0, totalTokens: 0, actualCostUsd: 0, simulatedCostUsd: 0, excludedRequests: 0 };
    row.requests += 1;
    row.totalTokens += item.totalTokens;
    const actual = priced.costs[index];
    const next = simulated.costs[position];
    countCoverage(baselineCoverage, priced.coverage[index]);
    countCoverage(targetCoverage, simulated.coverage[position]);
    if (actual === undefined || next === undefined) {
      row.excludedRequests += 1;
      excludedRequests += 1;
    } else {
      row.actualCostUsd += actual;
      row.simulatedCostUsd += next;
      actualCostUsd += actual;
      simulatedCostUsd += next;
      comparableRequests += 1;
    }
    rows.set(model, row);
  });
  return {
    targetModel,
    replayedModels: [...replaySet].sort(),
    targetPriced: isUsableModelPricing(resolvePricingForModel(targetModel, pricing).pricing),
    actualCostUsd: round(actualCostUsd),
    simulatedCostUsd: round(simulatedCostUsd),
    comparableRequests,
    excludedRequests,
    baselineCoverage,
    targetCoverage,
    rows: [...rows.values()]
      .map((row) => ({ ...row, actualCostUsd: round(row.actualCostUsd), simulatedCostUsd: round(row.simulatedCostUsd) }))
      .sort((a, b) => b.actualCostUsd - a.actualCostUsd || b.totalTokens - a.totalTokens),
    assumptions: ["same_token_counts", ...simulated.assumptions].filter((value, index, all) => all.indexOf(value) === index),
  };
}

function cacheWriteTokens(request: PricingRequest): { total: number; unknownDuration: number } {
  const split = (request.cacheCreationInputTokens5m ?? 0) + (request.cacheCreationInputTokens1h ?? 0) + (request.cacheCreationInputTokens30m ?? 0) + (request.cacheCreationInputTokens12h ?? 0);
  const total = request.cacheCreationInputTokens ?? split;
  return { total, unknownDuration: Math.max(total - split, 0) };
}

function cacheInsights(items: AnalysisItem[], costs: Array<number | undefined>, pricing: PricingTable, mode: AnalysisPricingMode, now: Date): CacheInsights {
  const withoutReads = priceItems(items, pricing, mode, now, (request) => ({ ...request, cachedInputTokens: 0 })).costs;
  const withoutWrites = priceItems(items, pricing, mode, now, (request) => ({
    ...request,
    cacheCreationInputTokens: 0,
    cacheCreationInputTokens5m: 0,
    cacheCreationInputTokens1h: 0,
    cacheCreationInputTokens30m: 0,
    cacheCreationInputTokens12h: 0,
  })).costs;
  const totals = emptyCacheRow("all", "All usage");
  const byModel = new Map<string, CacheInsightRow>();
  const bySource = new Map<string, CacheInsightRow>();
  const byRepo = new Map<string, CacheInsightRow>();
  items.forEach((item, index) => {
    // Without a split there is no input to measure; a row would read as a 0% hit rate.
    if (!hasTokenSplit(item.request)) return;
    const writes = cacheWriteTokens(item.request);
    const actual = costs[index];
    const noReads = withoutReads[index];
    const noWrites = withoutWrites[index];
    const readSavings = actual !== undefined && noReads !== undefined ? noReads - actual : 0;
    const writePremium = actual !== undefined && noWrites !== undefined ? actual - noWrites : 0;
    const model = modelKey(item.request.model);
    const targets = [
      totals,
      cacheRow(byModel, model, model),
      cacheRow(bySource, item.session.sourceClient, item.session.sourceClient),
      cacheRow(byRepo, item.session.repoRoot, item.session.repoName),
    ];
    for (const row of targets) {
      row.inputTokens += item.request.inputTokens;
      row.cachedInputTokens += item.request.cachedInputTokens;
      row.cacheWriteTokens += writes.total;
      row.unknownDurationWriteTokens += writes.unknownDuration;
      row.readSavingsUsd += readSavings;
      row.writePremiumUsd += writePremium;
      if (actual !== undefined) row.pricedRequests += 1;
      else if (item.request.cachedInputTokens > 0 || writes.total > 0) row.unpricedRequests += 1;
    }
  });
  const finish = (row: CacheInsightRow): CacheInsightRow => ({
    ...row,
    hitRate: row.inputTokens ? row.cachedInputTokens / row.inputTokens : 0,
    readSavingsUsd: round(row.readSavingsUsd),
    writePremiumUsd: round(row.writePremiumUsd),
    netSavingsUsd: round(row.readSavingsUsd - row.writePremiumUsd),
  });
  const sorted = (rows: Map<string, CacheInsightRow>, limit: number) => [...rows.values()].map(finish).sort((a, b) => b.inputTokens - a.inputTokens).slice(0, limit);
  return { totals: finish(totals), byModel: sorted(byModel, 12), bySource: sorted(bySource, 12), byRepo: sorted(byRepo, 10) };
}

function emptyCacheRow(id: string, label: string): CacheInsightRow {
  return { id, label, inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, unknownDurationWriteTokens: 0, hitRate: 0, readSavingsUsd: 0, writePremiumUsd: 0, netSavingsUsd: 0, pricedRequests: 0, unpricedRequests: 0 };
}

function cacheRow(rows: Map<string, CacheInsightRow>, id: string, label: string): CacheInsightRow {
  let row = rows.get(id);
  if (!row) {
    row = emptyCacheRow(id, label);
    rows.set(id, row);
  }
  return row;
}

function weeklyChange(sessions: NormalizedUsage[], items: AnalysisItem[], priced: PricedItems, weekEndMs: number): WeeklyChange {
  const currentStart = weekEndMs - WEEK_MS;
  const previousStart = weekEndMs - 2 * WEEK_MS;
  const week = () => ({ ...emptyCost(), missingUsageSessions: 0, inputTokens: 0, cachedInputTokens: 0, coverage: {} as CoverageCounts, sessions: new Set<NormalizedUsage>() });
  const current = week();
  const previous = week();
  function totals({ sessions, ...cost }: ReturnType<typeof week>) {
    return { ...cost, sessionCount: sessions.size, knownCostUsd: round(cost.knownCostUsd) };
  }
  const dimensions = { byModel: new Map<string, WeeklyDriverRow>(), byRepo: new Map<string, WeeklyDriverRow>(), bySource: new Map<string, WeeklyDriverRow>() };
  let undatedRequests = 0;
  items.forEach((item, index) => {
    if (item.timeMs === undefined) {
      undatedRequests += 1;
      return;
    }
    const inCurrent = item.timeMs > currentStart && item.timeMs <= weekEndMs;
    const inPrevious = item.timeMs > previousStart && item.timeMs <= currentStart;
    if (!inCurrent && !inPrevious) return;
    const cost = priced.costs[index];
    const status = priced.coverage[index];
    const period = inCurrent ? current : previous;
    addCost(period, item, cost);
    countCoverage(period.coverage, status);
    period.sessions.add(item.session);
    period.inputTokens += item.request.inputTokens;
    period.cachedInputTokens += item.request.cachedInputTokens;
    const model = modelKey(item.request.model);
    const keys: Array<[Map<string, WeeklyDriverRow>, string, string]> = [
      [dimensions.byModel, model, model],
      [dimensions.byRepo, item.session.repoRoot, item.session.repoName],
      [dimensions.bySource, item.session.sourceClient, item.session.sourceClient],
    ];
    for (const [rows, id, label] of keys) {
      const row = rows.get(id) ?? { id, label, currentCostUsd: 0, previousCostUsd: 0, deltaUsd: undefined, currentTokens: 0, previousTokens: 0, currentCoverage: {}, previousCoverage: {}, currentMissingUsageSessions: 0, previousMissingUsageSessions: 0 };
      countCoverage(inCurrent ? row.currentCoverage : row.previousCoverage, status);
      if (inCurrent) {
        row.currentCostUsd += cost ?? 0;
        row.currentTokens += item.totalTokens;
      } else {
        row.previousCostUsd += cost ?? 0;
        row.previousTokens += item.totalTokens;
      }
      rows.set(id, row);
    }
  });
  // A visible transcript can carry a start date but no token-bearing units.
  // Count it once without inventing a priced request or billing it at zero.
  for (const session of sessions) {
    if (current.sessions.has(session) || previous.sessions.has(session) || session.totalTokens > 0) continue;
    const start = timestamp(session.startedAt);
    if (start === undefined || start <= previousStart || start > weekEndMs) continue;
    const inCurrent = start > currentStart;
    const period = inCurrent ? current : previous;
    period.sessions.add(session);
    period.missingUsageSessions++;
    // Only drivers with recorded activity have a change to withhold; a missing model marks no model row.
    for (const row of [dimensions.byRepo.get(session.repoRoot), dimensions.bySource.get(session.sourceClient), session.model ? dimensions.byModel.get(session.model) : undefined]) {
      if (row) row[inCurrent ? "currentMissingUsageSessions" : "previousMissingUsageSessions"] += 1;
    }
  }
  const tokenChange = (row: WeeklyDriverRow) => Math.abs(row.currentTokens - row.previousTokens);
  const drivers = (rows: Map<string, WeeklyDriverRow>) => {
    const all = [...rows.values()].map((row): WeeklyDriverRow => {
      const comparable = !row.currentCoverage.unknown && !row.previousCoverage.unknown && !row.currentMissingUsageSessions && !row.previousMissingUsageSessions;
      return { ...row, currentCostUsd: round(row.currentCostUsd), previousCostUsd: round(row.previousCostUsd), deltaUsd: comparable ? round(row.currentCostUsd - row.previousCostUsd) : undefined };
    });
    // Rows without a comparable change have no rank, so they follow the ranked ones and keep up to 3 of the 8 places.
    const ranked = all.filter((row) => row.deltaUsd !== undefined).sort((a, b) => Math.abs(b.deltaUsd!) - Math.abs(a.deltaUsd!) || tokenChange(b) - tokenChange(a));
    const incomplete = all.filter((row) => row.deltaUsd === undefined).sort((a, b) => tokenChange(b) - tokenChange(a));
    return [...ranked.slice(0, 8 - Math.min(incomplete.length, 3)), ...incomplete].slice(0, 8);
  };
  const complete = [current, previous].every((period) => period.pricedRequests > 0 && !period.unpricedRequests && !period.missingUsageSessions);
  return {
    currentWeek: { from: new Date(currentStart).toISOString(), to: new Date(weekEndMs).toISOString() },
    previousWeek: { from: new Date(previousStart).toISOString(), to: new Date(currentStart).toISOString() },
    current: totals(current),
    previous: totals(previous),
    deltaUsd: complete ? round(current.knownCostUsd - previous.knownCostUsd) : undefined,
    undatedRequests,
    byModel: drivers(dimensions.byModel),
    byRepo: drivers(dimensions.byRepo),
    bySource: drivers(dimensions.bySource),
  };
}

function taskCosts(sessions: NormalizedUsage[], items: AnalysisItem[], costs: Array<number | undefined>): TaskCostSummary {
  // Different transcripts can share an upstream ID. Each normalized row owns its own costs.
  const bySession = new Map<NormalizedUsage, { cost: number; priced: number; unpriced: number }>();
  items.forEach((item, index) => {
    const entry = bySession.get(item.session) ?? { cost: 0, priced: 0, unpriced: 0 };
    const cost = costs[index];
    if (cost === undefined) entry.unpriced += 1;
    else {
      entry.cost += cost;
      entry.priced += 1;
    }
    bySession.set(item.session, entry);
  });
  const rows: TaskCostRow[] = sessions.map((session) => {
    const entry = bySession.get(session);
    return {
      sessionId: session.id,
      title: session.title,
      repoName: session.repoName,
      sourceClient: session.sourceClient,
      model: session.model,
      startedAt: session.startedAt,
      costUsd: entry?.priced ? round(entry.cost) : undefined,
      unpricedRequests: entry?.unpriced ?? 0,
      totalTokens: session.totalTokens,
      userPromptCount: session.userPromptCount,
      fileEditCount: session.fileEditCount,
    };
  });
  const known = rows.filter((row): row is TaskCostRow & { costUsd: number } => row.costUsd !== undefined);
  // Averages use complete tasks only; a subtotal would pull them down.
  const priced = known.filter((row) => !row.unpricedRequests);
  const values = priced.map((row) => row.costUsd).sort((a, b) => a - b);
  const total = values.reduce((sum, value) => sum + value, 0);
  const prompts = priced.reduce((sum, row) => sum + row.userPromptCount, 0);
  const edits = priced.reduce((sum, row) => sum + row.fileEditCount, 0);
  return {
    taskCount: rows.length,
    pricedTaskCount: priced.length,
    partialTaskCount: known.length - priced.length,
    unpricedTaskCount: rows.length - known.length,
    medianCostUsd: quantile(values, 0.5),
    p90CostUsd: quantile(values, 0.9),
    meanCostUsd: values.length ? round(total / values.length) : undefined,
    costPerPromptUsd: prompts ? round(total / prompts) : undefined,
    costPerEditUsd: edits ? round(total / edits) : undefined,
    top: [...known].sort((a, b) => b.costUsd - a.costUsd).slice(0, 10),
  };
}

/**
 * Estimated attribution: each priced unit goes to the first local commit in the same repo at or after its time,
 * within the window. Everything else stays unmatched rather than being spread across commits.
 */
function attributeCommits(items: AnalysisItem[], costs: Array<number | undefined>, input: CommitInput | undefined): CommitAttribution {
  const windowHours = input?.windowHours ?? 24;
  const base: CommitAttribution = {
    status: "unavailable",
    windowHours,
    reposConsidered: input?.reposConsidered ?? 0,
    reposRead: input?.byRepo.size ?? 0,
    reposSkipped: input?.reposSkipped ?? 0,
    commitCount: 0,
    commitsWithSpend: 0,
    matchedCostUsd: 0,
    matchedRequests: 0,
    matchedUnpricedRequests: 0,
    unmatchedCostUsd: 0,
    unmatchedRequests: 0,
    unmatchedUnpricedRequests: 0,
    medianCostPerCommitUsd: undefined,
    rows: [],
    notes: [],
  };
  const allUnmatched = { unmatchedCostUsd: round(costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0)), unmatchedRequests: items.length, unmatchedUnpricedRequests: costs.filter((cost) => cost === undefined).length };
  if (!input) return { ...base, ...allUnmatched };
  if (input.reposConsidered === 0) return { ...base, status: "no_repos", ...allUnmatched };
  const windowMs = windowHours * 60 * 60 * 1000;
  const sortedByRepo = new Map([...input.byRepo].map(([repo, commits]) => [repo, [...commits].sort((a, b) => a.committedAtMs - b.committedAtMs)]));
  const rows = new Map<string, CommitSpendRow & { sessions: Set<NormalizedUsage> }>();
  let matched = 0;
  let unmatched = 0;
  let unmatchedRequests = 0;
  let matchedUnpricedRequests = 0;
  let unmatchedUnpricedRequests = 0;
  items.forEach((item, index) => {
    const cost = costs[index];
    const commits = sortedByRepo.get(item.session.repoRoot);
    const commit = commits && item.timeMs !== undefined ? nextCommit(commits, item.timeMs) : undefined;
    if (!commit || item.timeMs === undefined || commit.committedAtMs - item.timeMs > windowMs) {
      unmatchedRequests += 1;
      if (cost === undefined) unmatchedUnpricedRequests += 1;
      else unmatched += cost;
      return;
    }
    const key = `${item.session.repoRoot}\u0000${commit.sha}`;
    const row = rows.get(key) ?? {
      repoName: item.session.repoName,
      sha: commit.sha.slice(0, 12),
      subject: commit.subject,
      committedAt: new Date(commit.committedAtMs).toISOString(),
      knownCostUsd: 0,
      requests: 0,
      unpricedRequests: 0,
      totalTokens: 0,
      sessionCount: 0,
      sessions: new Set<NormalizedUsage>(),
    };
    row.requests += 1;
    row.totalTokens += item.totalTokens;
    if (cost === undefined) {
      row.unpricedRequests += 1;
      matchedUnpricedRequests += 1;
    } else {
      row.knownCostUsd += cost;
      matched += cost;
    }
    row.sessions.add(item.session);
    rows.set(key, row);
  });
  // Commits whose attributed requests are all unpriced have no known spend; keep them out of spend counts. The median uses fully priced commits only.
  const spendRows = [...rows.values()]
    .filter((row) => row.requests > row.unpricedRequests)
    .map(({ sessions, ...row }) => ({ ...row, sessionCount: sessions.size, knownCostUsd: round(row.knownCostUsd) }));
  return {
    ...base,
    status: "ok",
    commitCount: [...sortedByRepo.values()].reduce((sum, commits) => sum + commits.length, 0),
    commitsWithSpend: spendRows.length,
    matchedCostUsd: round(matched),
    matchedRequests: items.length - unmatchedRequests,
    matchedUnpricedRequests,
    unmatchedCostUsd: round(unmatched),
    unmatchedRequests,
    unmatchedUnpricedRequests,
    medianCostPerCommitUsd: quantile(spendRows.filter((row) => !row.unpricedRequests).map((row) => row.knownCostUsd).sort((a, b) => a - b), 0.5),
    rows: spendRows.sort((a, b) => b.knownCostUsd - a.knownCostUsd).slice(0, 25),
    notes: input.reposSkipped ? [`${input.reposSkipped} repo${input.reposSkipped === 1 ? "" : "s"} could not be read with git; their spend stays unmatched.`] : [],
  };
}

function nextCommit(commits: GitCommit[], timeMs: number): GitCommit | undefined {
  let low = 0;
  let high = commits.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((commits[mid] as GitCommit).committedAtMs < timeMs) low = mid + 1;
    else high = mid;
  }
  return commits[low];
}

/** Repos and the time span commit attribution needs, so callers can bound git reads. */
export function commitScanTargets(sessions: NormalizedUsage[], maxRepos = 20): { repos: Array<{ repoRoot: string; repoName: string }>; sinceMs: number | undefined; untilMs: number | undefined; reposConsidered: number } {
  const spend = new Map<string, { repoName: string; tokens: number }>();
  let sinceMs: number | undefined;
  let untilMs: number | undefined;
  for (const session of sessions) {
    if (!session.repoRoot || session.repoRoot === "unknown") continue;
    const entry = spend.get(session.repoRoot) ?? { repoName: session.repoName, tokens: 0 };
    entry.tokens += session.totalTokens;
    spend.set(session.repoRoot, entry);
    // A date-sliced session keeps its original start; its timed requests bound the git read instead.
    const times = timedRequests(session)?.map((entry) => entry.ms) ?? [session.startedAt, session.endedAt, ...(session.pricingRequests ?? []).map((request) => request.timestamp)].map(timestamp);
    for (const ms of times) {
      if (ms === undefined) continue;
      sinceMs = sinceMs === undefined ? ms : Math.min(sinceMs, ms);
      untilMs = untilMs === undefined ? ms : Math.max(untilMs, ms);
    }
  }
  const repos = [...spend.entries()].sort((a, b) => b[1].tokens - a[1].tokens).slice(0, maxRepos).map(([repoRoot, entry]) => ({ repoRoot, repoName: entry.repoName }));
  return { repos, sinceMs, untilMs, reposConsidered: spend.size };
}

function quantile(sorted: number[], q: number): number | undefined {
  if (!sorted.length) return undefined;
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const value = (sorted[lower] as number) + ((sorted[upper] as number) - (sorted[lower] as number)) * (position - lower);
  return round(value);
}

function round(value: number): number {
  return Number((value + Number.EPSILON).toFixed(6));
}

// Efficiency has no weekly lookback, alternate model replay or Git dependency.
export function buildEfficiency(sessions: NormalizedUsage[], pricing: PricingTable, now = new Date()) {
  const items = sessions.flatMap(sessionAnalysisItems);
  const { costs } = priceItems(items, pricing, "current", now);
  return {
    totals: costTotals(items, costs),
    cache: cacheInsights(items, costs, pricing, "current", now),
    efficiency: efficiency(sessions, items, costs),
  };
}
