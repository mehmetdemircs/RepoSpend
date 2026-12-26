import { addCostCoverage, isLocalCommandSession, isPartlyPriced, unpricedTokensOf, type NormalizedUsage, type PricingRequest, type Summary, type UsageGroup } from "@repospend/types";
import { sessionPricingNotes, sessionWithRequests, timedRequests } from "./filters.js";
import { defaultPricing, type PricingTable } from "./pricing.js";

export type { Summary, UsageGroup } from "@repospend/types";

export function summarize(sessions: NormalizedUsage[]): Summary {
  const repos = groupByRepo(sessions);
  const cost = sumKnownCost(sessions);
  const inputTokens = sum(sessions, "inputTokens");
  const cachedInputTokens = sum(sessions, "cachedInputTokens");
  const cacheCreationInputTokens = optionalSum(sessions, "cacheCreationInputTokens");
  const cacheCreationInputTokens5m = optionalSum(sessions, "cacheCreationInputTokens5m");
  const cacheCreationInputTokens1h = optionalSum(sessions, "cacheCreationInputTokens1h");
  const cacheCreationInputTokens30m = optionalSum(sessions, "cacheCreationInputTokens30m");
  const cacheCreationInputTokens12h = optionalSum(sessions, "cacheCreationInputTokens12h");
  return {
    estimatedCostUsd: cost.knownCount > 0 ? cost.value : undefined,
    knownCostSessions: cost.knownCount,
    unpricedTokens: sessions.reduce((total, session) => total + unpricedTokensOf(session), 0) || undefined,
    partialCostSessions: sessions.filter(isPartlyPriced).length || undefined,
    totalTokens: sum(sessions, "totalTokens"),
    cachedInputTokens,
    cacheCreationInputTokens,
    cacheCreationInputTokens5m,
    cacheCreationInputTokens1h,
    cacheCreationInputTokens30m,
    cacheCreationInputTokens12h,
    inputTokens,
    outputTokens: sum(sessions, "outputTokens"),
    reasoningTokens: sum(sessions, "reasoningTokens"),
    cachedInputPct: inputTokens > 0 ? cachedInputTokens / inputTokens : 0,
    sessionCount: sessions.length,
    repoCount: repos.length,
    modelCount: new Set(sessions.flatMap((session) => sessionModelSlices(session).map((slice) => slice.model)).filter(Boolean)).size,
    mostExpensiveRepo: repos.filter((repo) => repo.estimatedCostUsd !== undefined).sort((a, b) => (b.estimatedCostUsd ?? 0) - (a.estimatedCostUsd ?? 0))[0],
    unknownCostSessions: sessions.filter((session) => session.estimatedCostUsd === undefined).length,
    userPromptCount: optionalSum(sessions, "userPromptCount"),
    assistantMessageCount: optionalSum(sessions, "assistantMessageCount"),
    toolCallCount: optionalSum(sessions, "toolCallCount"),
    shellCommandCount: optionalSum(sessions, "shellCommandCount"),
    failedToolCallCount: optionalSum(sessions, "failedToolCallCount"),
    nonZeroCommandEvents: optionalSum(sessions, "nonZeroCommandEvents"),
    importantCommandFailures: optionalSum(sessions, "importantCommandFailures"),
    harmlessNonZeroEvents: optionalSum(sessions, "harmlessNonZeroEvents"),
    exploratoryMisses: optionalSum(sessions, "exploratoryMisses"),
    repeatedFailureClusters: optionalSum(sessions, "repeatedFailureClusters"),
    fileReadCount: optionalSum(sessions, "fileReadCount"),
    fileEditCount: optionalSum(sessions, "fileEditCount"),
    rawEventCount: optionalSum(sessions, "rawEventCount"),
    parseFailureCount: sessions.filter((session) => session.parseStatus === "failed" || (session.parseErrors?.length ?? 0) > 0).length,
    unknownSurfaceSessions: sessions.filter((session) => session.detectedSurface === "unknown").length,
    noCodeChangeSessions: sessions.filter((session) => (session.fileEditCount ?? 0) === 0).length,
    researchOnlySessions: sessions.filter((session) => session.sessionOutcome === "research_only").length,
    warnings: unique(sessions.flatMap((session) => session.warnings)),
  };
}

export function groupByRepo(sessions: NormalizedUsage[]): UsageGroup[] {
  const groups = groupBy(sessions, (session) => session.repoRoot, (session) => session.repoName);
  return groups.map((group) => ({
    ...group,
    verified: sessions.some((s) => s.repoRoot === group.id && !s.warnings.includes("repo_unverified_no_git_root")),
  }));
}

export function groupByModel(allSessions: NormalizedUsage[]): UsageGroup[] {
  // A session that only ran local commands has no model to report as missing.
  const sessions = allSessions.filter((session) => !isLocalCommandSession(session));
  const groups = new Map<string, UsageGroup>();
  for (const session of sessions) {
    for (const slice of sessionModelSlices(session)) {
      const id = slice.model ?? "unknown-model";
      const group = groups.get(id) ?? emptyGroup(id, slice.model ?? "Model not recorded");
      accumulateGroup(group, session, slice);
      groups.set(id, group);
    }
  }
  const grouped = sortGroups([...groups.values()]);
  const unknownModelSessions = sessions.filter((session) => !session.model && !(session.modelUsage ?? []).some((entry) => entry.model));
  // Keep mixed unknown-model buckets generic; only relabel when every unknown model is the Claude synthetic zero-usage case.
  if (unknownModelSessions.length > 0 && unknownModelSessions.every(isClaudeSyntheticZeroUsageSession)) {
    return grouped.map((group) => group.id === "unknown-model" ? { ...group, label: "Claude synthetic / no usage" } : group);
  }
  return grouped;
}

interface ModelUsageSlice {
  model: string | undefined;
  inputTokens: number;
  cachedInputTokens: number;
  cacheCreationInputTokens: number;
  cacheCreationInputTokens5m: number;
  cacheCreationInputTokens1h: number;
  cacheCreationInputTokens30m: number;
  cacheCreationInputTokens12h: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | undefined;
  unpricedTokens: number | undefined;
}

// Sessions with request-level model attribution contribute each model's own token/cost slice;
// other sessions contribute their session-level model and totals.
function sessionModelSlices(session: NormalizedUsage): ModelUsageSlice[] {
  if (session.modelUsage?.length) {
    return session.modelUsage.map((entry) => ({
      model: entry.model,
      inputTokens: entry.inputTokens,
      cachedInputTokens: entry.cachedInputTokens,
      cacheCreationInputTokens: entry.cacheCreationInputTokens,
      cacheCreationInputTokens5m: 0,
      cacheCreationInputTokens1h: 0,
      cacheCreationInputTokens30m: entry.cacheCreationInputTokens30m ?? 0,
      cacheCreationInputTokens12h: entry.cacheCreationInputTokens12h ?? 0,
      outputTokens: entry.outputTokens,
      reasoningTokens: entry.reasoningTokens,
      totalTokens: entry.totalTokens,
      estimatedCostUsd: entry.estimatedCostUsd,
      unpricedTokens: entry.unpricedTokens,
    }));
  }
  return [{
    model: session.model,
    inputTokens: session.inputTokens,
    cachedInputTokens: session.cachedInputTokens,
    cacheCreationInputTokens: session.cacheCreationInputTokens ?? 0,
    cacheCreationInputTokens5m: session.cacheCreationInputTokens5m ?? 0,
    cacheCreationInputTokens1h: session.cacheCreationInputTokens1h ?? 0,
    cacheCreationInputTokens30m: session.cacheCreationInputTokens30m ?? 0,
    cacheCreationInputTokens12h: session.cacheCreationInputTokens12h ?? 0,
    outputTokens: session.outputTokens,
    reasoningTokens: session.reasoningTokens,
    totalTokens: session.totalTokens,
    estimatedCostUsd: session.estimatedCostUsd,
    unpricedTokens: session.unpricedTokens,
  }];
}

export function groupBySourceApp(sessions: NormalizedUsage[]): UsageGroup[] {
  return groupBy(sessions, (session) => session.sourceApp, (session) => session.sourceApp);
}

export type ModelDays = Map<string, Map<string, number>>;
export type AgentBuckets = Map<NormalizedUsage["sourceClient"], Map<string, number>>;

/** Groups by UTC day of each request when request times are complete, else by session start; `pricing` reprices split sessions (pass the scan's table). */
export function groupByDay(sessions: NormalizedUsage[], pricing: PricingTable = defaultPricing, agents?: AgentBuckets, models?: ModelDays): UsageGroup[] {
  return groupByTime(sessions, dateKey, pricing, agents, models);
}

/** Groups by UTC hour of each request when request times are complete, else by session start. */
export function groupByHour(sessions: NormalizedUsage[], pricing: PricingTable = defaultPricing, agents?: AgentBuckets): UsageGroup[] {
  return groupByTime(sessions, hourKey, pricing, agents);
}

// A session active on several days counts once per day; its tokens and cost split by request time.
function groupByTime(sessions: NormalizedUsage[], keyOf: (date?: string) => string, pricing: PricingTable, agents?: AgentBuckets, models?: ModelDays): UsageGroup[] {
  const groups = new Map<string, UsageGroup>();
  for (const session of sessions) {
    timeSlices(session, keyOf, pricing).forEach(([id, slice], index) => {
      const group = groups.get(id) ?? emptyGroup(id, id);
      // Reuse the exact chart slice instead of repricing every request a second time.
      if (agents) {
        const buckets = agents.get(session.sourceClient) ?? new Map<string, number>();
        buckets.set(id, (buckets.get(id) ?? 0) + slice.totalTokens);
        agents.set(session.sourceClient, buckets);
      }
      if (models) {
        for (const part of sessionModelSlices(slice)) {
          const key = part.model ?? "unknown-model";
          const series = models.get(key) ?? new Map<string, number>();
          series.set(id, (series.get(id) ?? 0) + part.totalTokens);
          models.set(key, series);
        }
      }
      // Messages can't be split by request, so they stay on the session's first bucket.
      accumulateGroup(group, index === 0 ? slice : { ...slice, messageCount: 0 }, slice);
      groups.set(id, group);
    });
  }
  return sortGroups([...groups.values()]);
}

function timeSlices(session: NormalizedUsage, keyOf: (date?: string) => string, pricing: PricingTable): Array<[string, NormalizedUsage]> {
  const timed = timedRequests(session);
  if (!timed) return [[keyOf(session.startedAt), session]];
  const buckets = new Map<string, PricingRequest[]>();
  for (const { request, ms } of [...timed].sort((left, right) => left.ms - right.ms)) {
    const key = keyOf(new Date(ms).toISOString());
    const bucket = buckets.get(key);
    if (bucket) bucket.push(request);
    else buckets.set(key, [request]);
  }
  if (buckets.size === 1) return [[buckets.keys().next().value as string, session]];
  const stale = sessionPricingNotes(session, pricing);
  return [...buckets].map(([key, requests]) => [key, sessionWithRequests(session, requests, pricing, stale)]);
}

function groupBy(sessions: NormalizedUsage[], keyFn: (session: NormalizedUsage) => string, labelFn: (session: NormalizedUsage) => string): UsageGroup[] {
  const groups = new Map<string, UsageGroup>();
  for (const session of sessions) {
    const id = keyFn(session);
    const group = groups.get(id) ?? emptyGroup(id, labelFn(session));
    accumulateGroup(group, session, session);
    groups.set(id, group);
  }
  return sortGroups([...groups.values()]);
}

function emptyGroup(id: string, label: string): UsageGroup {
  return {
    id,
    label,
    estimatedCostUsd: undefined,
    knownCostSessions: 0,
    unknownCostSessions: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    cacheCreationInputTokens: 0,
    cacheCreationInputTokens5m: 0,
    cacheCreationInputTokens1h: 0,
    cacheCreationInputTokens30m: 0,
    cacheCreationInputTokens12h: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    sessionCount: 0,
    messageCount: 0,
    warnings: [],
  };
}

function accumulateGroup(group: UsageGroup, session: NormalizedUsage, slice: Pick<NormalizedUsage, "inputTokens" | "cachedInputTokens" | "outputTokens" | "reasoningTokens" | "totalTokens" | "estimatedCostUsd" | "unpricedTokens"> & { cacheCreationInputTokens?: number | undefined; cacheCreationInputTokens5m?: number | undefined; cacheCreationInputTokens1h?: number | undefined; cacheCreationInputTokens30m?: number | undefined; cacheCreationInputTokens12h?: number | undefined }): void {
  group.inputTokens += slice.inputTokens;
  group.cachedInputTokens += slice.cachedInputTokens;
  group.cacheCreationInputTokens = (group.cacheCreationInputTokens ?? 0) + (slice.cacheCreationInputTokens ?? 0);
  group.cacheCreationInputTokens5m = (group.cacheCreationInputTokens5m ?? 0) + (slice.cacheCreationInputTokens5m ?? 0);
  group.cacheCreationInputTokens1h = (group.cacheCreationInputTokens1h ?? 0) + (slice.cacheCreationInputTokens1h ?? 0);
  group.cacheCreationInputTokens30m = (group.cacheCreationInputTokens30m ?? 0) + (slice.cacheCreationInputTokens30m ?? 0);
  group.cacheCreationInputTokens12h = (group.cacheCreationInputTokens12h ?? 0) + (slice.cacheCreationInputTokens12h ?? 0);
  group.outputTokens += slice.outputTokens;
  group.reasoningTokens += slice.reasoningTokens;
  group.totalTokens += slice.totalTokens;
  group.sessionCount += 1;
  group.messageCount += session.messageCount;
  group.warnings = unique([...group.warnings, ...session.warnings]);
  addCostCoverage(group, slice);
}

function sortGroups(groups: UsageGroup[]): UsageGroup[] {
  return groups.sort((a, b) => (b.estimatedCostUsd ?? 0) - (a.estimatedCostUsd ?? 0) || b.totalTokens - a.totalTokens);
}

function isClaudeSyntheticZeroUsageSession(session: NormalizedUsage): boolean {
  return session.warnings.includes("claude_synthetic_zero_usage");
}

/** The gap is derived, so sessions with only a token total report it like every other view. Request data never leaves the machine. */
export function toJson(sessions: NormalizedUsage[]): string {
  return JSON.stringify(sessions.map((session) => ({ ...session, pricingRequests: undefined, unpricedTokens: unpricedTokensOf(session) || undefined })), null, 2);
}

export function toCsv(sessions: NormalizedUsage[]): string {
  const columns: Array<keyof NormalizedUsage> = [
    "id",
    "sourceClient",
    "sourceApp",
    "sourceAppRaw",
    "sourcePath",
    "repoRoot",
    "repoName",
    "cwd",
    "gitRemoteUrl",
    "gitBranch",
    "title",
    "startedAt",
    "endedAt",
    "model",
    "provider",
    "inputTokens",
    "cachedInputTokens",
    "cacheCreationInputTokens",
    "cacheCreationInputTokens5m",
    "cacheCreationInputTokens1h",
    "cacheCreationInputTokens30m",
    "cacheCreationInputTokens12h",
    "outputTokens",
    "reasoningTokens",
    "reasoningOutputTokens",
    "totalTokens",
    "tokenAggregationMethod",
    "tokenConfidence",
    "tokenSnapshotCount",
    "estimatedCostUsd",
    "unpricedTokens",
    "messageCount",
    "rawTokenTotal",
    "warnings",
    "codexHome",
    "durationMs",
    "rawEventCount",
    "parseStatus",
    "parseErrors",
    "detectedSurface",
    "surfaceConfidence",
    "surfaceReason",
    "userPromptCount",
    "assistantMessageCount",
    "toolCallCount",
    "shellCommandCount",
    "failedToolCallCount",
    "nonZeroCommandEvents",
    "importantCommandFailures",
    "harmlessNonZeroEvents",
    "exploratoryMisses",
    "repeatedFailureClusters",
    "commandIssueSeverity",
    "commandIssueImpact",
    "topFailureType",
    "fileReadCount",
    "fileEditCount",
    "sessionOutcome",
    "worktreeRoot",
  ];
  const rows = sessions.map((session) => columns.map((column) => csvEscape(column === "unpricedTokens" ? unpricedTokensOf(session) : Array.isArray(session[column]) ? (session[column] as string[]).join(";") : session[column])));
  return [columns.join(","), ...rows.map((row) => row.join(","))].join("\n");
}

function csvEscape(value: unknown): string {
  if (value === undefined || value === null) return "";
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function sum(sessions: NormalizedUsage[], key: "inputTokens" | "cachedInputTokens" | "outputTokens" | "reasoningTokens" | "totalTokens"): number {
  return sessions.reduce((total, session) => total + session[key], 0);
}

function optionalSum(
  sessions: NormalizedUsage[],
  key:
    | "userPromptCount"
    | "assistantMessageCount"
    | "toolCallCount"
    | "shellCommandCount"
    | "failedToolCallCount"
    | "nonZeroCommandEvents"
    | "importantCommandFailures"
    | "harmlessNonZeroEvents"
    | "exploratoryMisses"
    | "repeatedFailureClusters"
    | "cacheCreationInputTokens"
    | "cacheCreationInputTokens5m"
    | "cacheCreationInputTokens1h"
    | "cacheCreationInputTokens30m"
    | "cacheCreationInputTokens12h"
    | "fileReadCount"
    | "fileEditCount"
    | "rawEventCount",
): number {
  return sessions.reduce((total, session) => total + (session[key] ?? 0), 0);
}

function sumKnownCost(sessions: NormalizedUsage[]): { value: number; knownCount: number } {
  return sessions.reduce<{ value: number; knownCount: number }>(
    (state, session) => ({
      value: roundCurrency(state.value + (session.estimatedCostUsd ?? 0)),
      knownCount: state.knownCount + (session.estimatedCostUsd === undefined ? 0 : 1),
    }),
    { value: 0, knownCount: 0 },
  );
}

function dateKey(date?: string): string {
  return date ? date.slice(0, 10) : "unknown-date";
}

function hourKey(date?: string): string {
  if (!date) return "unknown-hour";
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return "unknown-hour";
  return parsed.toISOString().slice(0, 13) + ":00:00.000Z";
}

function roundCurrency(value: number): number {
  return Number(value.toFixed(6));
}

function unique(values: string[]): string[] {
  return [...new Set(values)].sort();
}
