import { efficiency } from "./efficiency-report.js";
import type {
  AnalysisCost,
  AnalysisGranularity,
  AnalysisPricingMode,
  CacheInsightRow,
  CacheInsights,
  CommitAttribution,
  CommitSpendRow,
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
import { isUsableModelPricing, resolvePricingForModel } from "@repospend/types";
import { timedRequests, timestamp } from "./filters.js";
import { calculateRequestCosts, type PricingTable } from "./pricing.js";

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
  const pricing = input.pricing;
  const items = input.sessions.flatMap(sessionAnalysisItems);
  const current = priceItems(items, pricing, "current");
  const historical = priceItems(items, pricing, "historical");
  const priced = mode === "historical" ? historical : current;
  const costs = priced.costs;
  const weeklyItems = input.weeklySessions ? input.weeklySessions.flatMap(sessionAnalysisItems) : items;
  const weeklyCosts = input.weeklySessions ? priceItems(weeklyItems, pricing, mode).costs : costs;
  const whatIfModels = Object.entries(pricing)
    .filter(([model, row]) => !model.endsWith("-long-context") && isUsableModelPricing(row))
    .map(([model]) => model)
    .sort();

  return {
    generatedAt: (input.now ?? new Date()).toISOString(),
    pricingMode: mode,
    totals: {
      ...costTotals(items, costs),
      sessionCount: input.sessions.length,
      dashboardKnownCostUsd: round(input.sessions.reduce((sum, session) => sum + (session.estimatedCostUsd ?? 0), 0)),
    },
    granularity: granularityTotals(items),
    coverage: pricingCoverage(items, priced, pricing),
    historical: historicalComparison(items, current.costs, historical.costs),
    whatIf: input.whatIf && whatIfModels.includes(input.whatIf.targetModel)
      ? simulateWhatIf(items, costs, pricing, mode, input.whatIf.targetModel, input.whatIf.replayModels ?? [])
      : undefined,
    comparisons: input.whatIf && whatIfModels.includes(input.whatIf.targetModel)
      ? [...new Set(input.whatIf.compare)].filter(id => id !== input.whatIf?.targetModel && whatIfModels.includes(id))
          .slice(0, 2).map(id => simulateWhatIf(items, costs, pricing, mode, id, input.whatIf?.replayModels ?? []))
      : [],
    whatIfModels,
    cache: cacheInsights(items, costs, pricing, mode),
    weekly: weeklyChange(input.weeklySessions ?? input.sessions, weeklyItems, weeklyCosts, input.weekEndMs ?? (input.now ?? new Date()).getTime()),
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
      totalTokens: request.inputTokens + request.outputTokens + request.reasoningTokens,
      priceable: true,
    }));
  } else if (session.modelUsage?.length) {
    items = session.modelUsage.map((slice) => ({
      request: withSource(usageRequest(slice)),
      session,
      timeMs: sessionTime,
      granularity: "model_slice",
      totalTokens: slice.totalTokens,
      priceable: slice.estimatedCostUsd !== undefined,
    }));
  } else {
    items = [{ request: withSource(usageRequest(session)), session, timeMs: sessionTime, granularity: "session", totalTokens: session.totalTokens, priceable: session.estimatedCostUsd !== undefined }];
  }
  // Units with no token data cannot be priced honestly (a $0 estimate would be invented).
  return items.filter((item) => item.request.inputTokens + item.request.outputTokens + item.request.reasoningTokens > 0);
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
function priceItems(items: AnalysisItem[], pricing: PricingTable, mode: AnalysisPricingMode, transform: (request: PricingRequest) => PricingRequest = (request) => request): PricedItems {
  const result = calculateRequestCosts(items.map((item) => transform(item.request)), pricing, mode === "historical" ? { historical: true } : undefined);
  return {
    costs: result.requestCosts.map((cost, index) => (items[index]?.priceable ? cost : undefined)),
    coverage: result.requestCoverage.map((status, index) => (items[index]?.priceable ? status : "unknown")),
    assumptions: result.assumptions,
  };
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
    byStatus[row.status].models += 1;
  }
  const totalTokens = items.reduce((sum, item) => sum + item.totalTokens, 0);
  return {
    rows: [...rows.values()].map((row) => ({ ...row, knownCostUsd: round(row.knownCostUsd) })).sort((a, b) => b.totalTokens - a.totalTokens),
    byStatus,
    pricedTokenShare: totalTokens ? (totalTokens - byStatus.unknown.totalTokens) / totalTokens : 0,
  };
}

/** A row is only as clean as its requests: one status wins outright; any unpriced or assumed request makes a mixed row partial. */
function rowCoverageStatus(statuses: Set<PricingCoverageStatus>): PricingCoverageStatus {
  if (statuses.size <= 1) return [...statuses][0] ?? "unknown";
  if (statuses.has("unknown") || statuses.has("partial")) return "partial";
  return statuses.has("override") ? "override" : statuses.has("inherited") ? "inherited" : statuses.has("exact") ? "exact" : "free";
}

function historicalComparison(items: AnalysisItem[], currentCosts: Array<number | undefined>, historicalCosts: Array<number | undefined>): HistoricalPricingComparison {
  const rows = new Map<string, { model: string; requests: number; currentCostUsd: number; historicalCostUsd: number }>();
  let currentCostUsd = 0;
  let historicalCostUsd = 0;
  let comparableRequests = 0;
  let undatedRequests = 0;
  items.forEach((item, index) => {
    if (item.request.timestamp === undefined) undatedRequests += 1;
    const current = currentCosts[index];
    const historical = historicalCosts[index];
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

function simulateWhatIf(items: AnalysisItem[], costs: Array<number | undefined>, pricing: PricingTable, mode: AnalysisPricingMode, targetModel: string, replayModels: string[]): WhatIfResult {
  const replaySet = new Set(replayModels);
  const replayed = items.flatMap((item, index) => (replaySet.size === 0 || replaySet.has(modelKey(item.request.model)) ? [{ item, index }] : []));
  // Token counts, cache shape, and whole-request size are kept, so long-context thresholds still apply to the target card.
  const simulated = priceItems(replayed.map(({ item }) => item), pricing, mode, (request) => ({ ...request, model: targetModel }));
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
    const actual = costs[index];
    const next = simulated.costs[position];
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

function cacheInsights(items: AnalysisItem[], costs: Array<number | undefined>, pricing: PricingTable, mode: AnalysisPricingMode): CacheInsights {
  const withoutReads = priceItems(items, pricing, mode, (request) => ({ ...request, cachedInputTokens: 0 })).costs;
  const withoutWrites = priceItems(items, pricing, mode, (request) => ({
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
  return { id, label, inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, unknownDurationWriteTokens: 0, hitRate: 0, readSavingsUsd: 0, writePremiumUsd: 0, netSavingsUsd: 0 };
}

function cacheRow(rows: Map<string, CacheInsightRow>, id: string, label: string): CacheInsightRow {
  let row = rows.get(id);
  if (!row) {
    row = emptyCacheRow(id, label);
    rows.set(id, row);
  }
  return row;
}

function weeklyChange(sessions: NormalizedUsage[], items: AnalysisItem[], costs: Array<number | undefined>, weekEndMs: number): WeeklyChange {
  const currentStart = weekEndMs - WEEK_MS;
  const previousStart = weekEndMs - 2 * WEEK_MS;
  const week = () => ({ ...emptyCost(), missingUsageSessions: 0, inputTokens: 0, cachedInputTokens: 0, sessions: new Set<NormalizedUsage>() });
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
    const cost = costs[index];
    const period = inCurrent ? current : previous;
    addCost(period, item, cost);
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
      const row = rows.get(id) ?? { id, label, currentCostUsd: 0, previousCostUsd: 0, deltaUsd: 0, currentTokens: 0, previousTokens: 0 };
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
    const period = start > currentStart ? current : previous;
    period.sessions.add(session);
    period.missingUsageSessions++;
  }
  const drivers = (rows: Map<string, WeeklyDriverRow>) => [...rows.values()]
    .map((row) => ({ ...row, currentCostUsd: round(row.currentCostUsd), previousCostUsd: round(row.previousCostUsd), deltaUsd: round(row.currentCostUsd - row.previousCostUsd) }))
    .sort((a, b) => Math.abs(b.deltaUsd) - Math.abs(a.deltaUsd) || Math.abs(b.currentTokens - b.previousTokens) - Math.abs(a.currentTokens - a.previousTokens))
    .slice(0, 8);
  return {
    currentWeek: { from: new Date(currentStart).toISOString(), to: new Date(weekEndMs).toISOString() },
    previousWeek: { from: new Date(previousStart).toISOString(), to: new Date(currentStart).toISOString() },
    current: totals(current),
    previous: totals(previous),
    deltaUsd: round(current.knownCostUsd - previous.knownCostUsd),
    undatedRequests,
    byModel: drivers(dimensions.byModel),
    byRepo: drivers(dimensions.byRepo),
    bySource: drivers(dimensions.bySource),
  };
}

function taskCosts(sessions: NormalizedUsage[], items: AnalysisItem[], costs: Array<number | undefined>): TaskCostSummary {
  // Different transcripts can share an upstream ID. Each normalized row owns its own costs.
  const bySession = new Map<NormalizedUsage, { cost: number; unpriced: boolean }>();
  items.forEach((item, index) => {
    const entry = bySession.get(item.session) ?? { cost: 0, unpriced: false };
    const cost = costs[index];
    if (cost === undefined) entry.unpriced = true;
    else entry.cost += cost;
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
      costUsd: entry && !entry.unpriced ? round(entry.cost) : undefined,
      totalTokens: session.totalTokens,
      userPromptCount: session.userPromptCount,
      fileEditCount: session.fileEditCount,
    };
  });
  const priced = rows.filter((row): row is TaskCostRow & { costUsd: number } => row.costUsd !== undefined);
  const values = priced.map((row) => row.costUsd).sort((a, b) => a - b);
  const total = values.reduce((sum, value) => sum + value, 0);
  const prompts = priced.reduce((sum, row) => sum + row.userPromptCount, 0);
  const edits = priced.reduce((sum, row) => sum + row.fileEditCount, 0);
  return {
    taskCount: rows.length,
    pricedTaskCount: priced.length,
    unpricedTaskCount: rows.length - priced.length,
    medianCostUsd: quantile(values, 0.5),
    p90CostUsd: quantile(values, 0.9),
    meanCostUsd: values.length ? round(total / values.length) : undefined,
    costPerPromptUsd: prompts ? round(total / prompts) : undefined,
    costPerEditUsd: edits ? round(total / edits) : undefined,
    top: [...priced].sort((a, b) => b.costUsd - a.costUsd).slice(0, 10),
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
    unmatchedCostUsd: 0,
    unmatchedRequests: 0,
    medianCostPerCommitUsd: undefined,
    rows: [],
    notes: [],
  };
  if (!input) return { ...base, unmatchedCostUsd: round(costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0)), unmatchedRequests: items.length };
  if (input.reposConsidered === 0) return { ...base, status: "no_repos", unmatchedRequests: items.length };
  const windowMs = windowHours * 60 * 60 * 1000;
  const sortedByRepo = new Map([...input.byRepo].map(([repo, commits]) => [repo, [...commits].sort((a, b) => a.committedAtMs - b.committedAtMs)]));
  const rows = new Map<string, CommitSpendRow & { sessions: Set<NormalizedUsage> }>();
  const pricedRows = new Set<string>();
  let matched = 0;
  let unmatched = 0;
  let unmatchedRequests = 0;
  items.forEach((item, index) => {
    const cost = costs[index];
    const commits = sortedByRepo.get(item.session.repoRoot);
    const commit = commits && item.timeMs !== undefined ? nextCommit(commits, item.timeMs) : undefined;
    if (!commit || item.timeMs === undefined || commit.committedAtMs - item.timeMs > windowMs) {
      unmatchedRequests += 1;
      unmatched += cost ?? 0;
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
      totalTokens: 0,
      sessionCount: 0,
      sessions: new Set<NormalizedUsage>(),
    };
    row.requests += 1;
    if (cost !== undefined) pricedRows.add(key);
    row.totalTokens += item.totalTokens;
    row.knownCostUsd += cost ?? 0;
    row.sessions.add(item.session);
    rows.set(key, row);
    matched += cost ?? 0;
  });
  // Commits whose attributed requests are all unpriced have no known spend; keep them out of spend counts and the median.
  const spendRows = [...rows.entries()]
    .filter(([key]) => pricedRows.has(key))
    .map(([, { sessions, ...row }]) => ({ ...row, sessionCount: sessions.size, knownCostUsd: round(row.knownCostUsd) }));
  return {
    ...base,
    status: "ok",
    commitCount: [...sortedByRepo.values()].reduce((sum, commits) => sum + commits.length, 0),
    commitsWithSpend: spendRows.length,
    matchedCostUsd: round(matched),
    unmatchedCostUsd: round(unmatched),
    unmatchedRequests,
    medianCostPerCommitUsd: quantile(spendRows.map((row) => row.knownCostUsd).sort((a, b) => a - b), 0.5),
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
export function buildEfficiency(sessions: NormalizedUsage[], pricing: PricingTable) {
  const items = sessions.flatMap(sessionAnalysisItems);
  const { costs } = priceItems(items, pricing, "current");
  return {
    totals: costTotals(items, costs),
    cache: cacheInsights(items, costs, pricing, "current"),
    efficiency: efficiency(sessions, items, costs),
  };
}
