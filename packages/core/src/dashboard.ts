import { requestTokens, type DashboardSnapshot, type DashboardSourceStats, type NormalizedUsage, type SourceStatus, type UsageFilters } from "@repospend/types";
import { type AgentBuckets, type ModelDays, groupByDay, groupByHour, groupByModel, groupBySourceApp, summarize } from "./aggregate.js";
import { buildDataConfidence } from "./data-confidence.js";
import { filterUsage } from "./filters.js";
import { buildRepoRollups } from "./repo-rollup.js";
import type { PricingTable } from "./pricing.js";
import { buildUsageHealth } from "./usage-health.js";

export type { DashboardSnapshot, DashboardSourceStats, ScanOverview } from "@repospend/types";

export interface DashboardSnapshotInput {
  sources: SourceStatus[];
  sourceStats: DashboardSourceStats[];
  sessions: NormalizedUsage[];
  filters?: UsageFilters;
  /** Table the scan priced sessions with; reprices sessions a date filter or day/hour bucket cuts partway through. */
  pricing?: PricingTable;
}

export function buildDashboardSnapshot(input: DashboardSnapshotInput): DashboardSnapshot {
  const allSessions = input.sessions.filter(isDashboardVisibleSession);
  const filteredSessions = filterUsage(input.sessions, input.filters ?? {}, input.pricing);
  const visibleSessions = filteredSessions.filter(isDashboardVisibleSession);
  // Request-level usage stays in memory for /api/analysis and day/hour splits; responses and exports carry session totals only.
  const sessions = visibleSessions.map(withoutPricingRequests);
  const summary = summarize(sessions);
  // Per-repo days are split by request time before requests are stripped from the response.
  const repos = buildRepoRollups(sessions).map((repo) => ({ ...repo, days: groupByDay(visibleSessions.filter((session) => session.repoRoot === repo.id), input.pricing) }));
  const sourceApps = groupBySourceApp(sessions);
  const scan = {
    sessionCount: allSessions.length,
    zeroTokenSessionCount: input.sessions.length - allSessions.length,
    repoCount: buildRepoRollups(allSessions).length,
    modelCount: groupByModel(allSessions).length,
    sourceAppCount: groupBySourceApp(allSessions).length,
    rawSessionCount: input.sessions.length,
    rawEventCount: allSessions.reduce((sum, session) => sum + (session.rawEventCount ?? 0), 0),
    parseFailureCount: allSessions.filter((session) => session.parseStatus === "failed" || (session.parseErrors?.length ?? 0) > 0).length,
    sessionFileCount: input.sourceStats.reduce((sum, source) => sum + source.sessionFileCount, 0),
    lastScannedAt: input.sourceStats.map((source) => source.lastScannedAt).sort().at(-1) ?? new Date().toISOString(),
  };
  const daily: AgentBuckets = new Map();
  const byHour: AgentBuckets = new Map();
  const models: ModelDays = new Map();
  const days = groupByDay(visibleSessions, input.pricing, daily, models);
  const hours = groupByHour(visibleSessions, input.pricing, byHour);
  const hourly = days.length <= 3 && hours.length >= 4;
  const agentActivity = [...new Set(visibleSessions.map(s => s.sourceClient))].map(client => {
    const subset = visibleSessions.filter(s => s.sourceClient === client);
    const groups = new Map<string, {model:string; effort:string; requests:number; tokens:number}>();
    for (const session of subset) {
      for (const unit of session.pricingRequests ?? []) {
        if (unit.aggregate) continue;
        const effort = unit.effort ?? unit.signals?.effort ?? "Unknown";
        const model = unit.model ?? "Unknown";
        const key = JSON.stringify([model, effort]);
        const row = groups.get(key) ?? {model, effort, requests:0, tokens:0};
        row.requests++;
        row.tokens += requestTokens(unit);
        groups.set(key,row);
      }
    }
    const series = (hourly ? byHour : daily).get(client);
    return {
      client,
      interval: hourly ? "hour" as const : "day" as const,
      buckets: Array.from(series ?? [], ([id,totalTokens])=>({id,totalTokens})).sort((a,b)=>a.id.localeCompare(b.id)),
      efforts: [...groups.values()].sort((a,b)=>b.tokens-a.tokens),
    };
  });
  return {
    agentActivity,
    modelDays: Array.from(models, ([model, series]) => ({
      model,
      days: Array.from(series, ([id, totalTokens]) => ({ id, totalTokens })),
    })),
    sources: input.sources,
    sourceStats: input.sourceStats,
    scan,
    sessions,
    skippedZeroTokenSessions: filteredSessions.length - sessions.length,
    summary,
    repos,
    days,
    hours,
    models: groupByModel(sessions),
    sourceApps,
    health: buildUsageHealth({ sessions, summary, repos, sourceApps, scan }),
    confidence: buildDataConfidence({ sources: input.sources, sourceStats: input.sourceStats, sessions, scan }),
  };
}

function withoutPricingRequests(session: NormalizedUsage): NormalizedUsage {
  // Cached previews can end halfway through an emoji. Keep exports readable by strict JSON clients.
  const hasBrokenPreview = session.promptTimeline?.some((item) => /[\uD800-\uDFFF]/u.test(item.text));
  if (!session.pricingRequests && !hasBrokenPreview) return session;
  const copy = { ...session };
  if (hasBrokenPreview && session.promptTimeline) {
    copy.promptTimeline = session.promptTimeline.map((item) => ({
      ...item, text: item.text.replace(/[\uD800-\uDFFF]/gu, "\uFFFD"),
    }));
  }
  delete copy.pricingRequests;
  return copy;
}

/** Zero-token sessions stay visible (with unknown cost) for sources that can legitimately omit token data; Codex zero-token rollouts are noise. */
export function isDashboardVisibleSession(session: NormalizedUsage): boolean {
  return session.totalTokens > 0 || (session.sourceClient !== "codex" && session.sourceClient !== "unknown");
}
