import type { DashboardSnapshot, DashboardSourceStats, NormalizedUsage, SourceStatus, UsageFilters } from "@repospend/types";
import { groupByDay, groupByHour, groupByModel, groupBySourceApp, summarize } from "./aggregate.js";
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
  return {
    sources: input.sources,
    sourceStats: input.sourceStats,
    scan,
    sessions,
    skippedZeroTokenSessions: filteredSessions.length - sessions.length,
    summary,
    repos,
    days: groupByDay(visibleSessions, input.pricing),
    hours: groupByHour(visibleSessions, input.pricing),
    models: groupByModel(sessions),
    sourceApps,
    health: buildUsageHealth({ sessions, summary, repos, sourceApps, scan }),
    confidence: buildDataConfidence({ sources: input.sources, sourceStats: input.sourceStats, sessions, scan }),
  };
}

function withoutPricingRequests(session: NormalizedUsage): NormalizedUsage {
  if (!session.pricingRequests) return session;
  const copy = { ...session };
  delete copy.pricingRequests;
  return copy;
}

/** Zero-token sessions stay visible (with unknown cost) for sources that can legitimately omit token data; Codex zero-token rollouts are noise. */
export function isDashboardVisibleSession(session: NormalizedUsage): boolean {
  return session.totalTokens > 0 || (session.sourceClient !== "codex" && session.sourceClient !== "unknown");
}
