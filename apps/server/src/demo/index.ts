import { defaultPricing as demoPricing, buildEfficiency, buildCostAnalysis, buildDashboardSnapshot, calculateRequestCostsUsd, commitScanTargets, filterUsage, isDashboardVisibleSession, upperBound, type GitCommit } from "@repospend/core";
import type { CostAnalysisResponse, DashboardSnapshot, NormalizedUsage, PricingRequest, UsageFilters } from "@repospend/types";
import { displaySessions, type AnalysisReadOptions, type DashboardReadOptions } from "../dashboard-query.js";
import { baseDate, demoInputs, demoSources, demoSourceStats, type DemoSessionInput } from "./fixtures.js";

import { demoGain, demoReductions } from "./rtk.js";

export function readDemoRtkGain() { return demoGain(demoSessions); }
export function readDemoReductions(filters: UsageFilters) { return demoReductions(demoSessions, filters); }

export function readDemoEfficiency(filters: UsageFilters, options: DashboardReadOptions) {
  const sessions = filterUsage(displaySessions(demoSessions, options), filters, demoPricing).filter(isDashboardVisibleSession);
  return buildEfficiency(sessions, demoPricing, demoDate);
}

export function demoModeEnabled(): boolean {
  return process.env.REPOSPEND_DEMO_DATA === "lotr";
}

export function readDemoDashboardData(filters: UsageFilters = {}, options: DashboardReadOptions = {}): DashboardSnapshot {
  return buildDashboardSnapshot({
    sources: demoSources,
    sourceStats: demoSourceStats,
    sessions: displaySessions(demoSessions, options),
    filters,
    pricing: demoPricing,
  });
}

// Rates stay on the fictional snapshot date, whatever the visitor's clock says.
const demoDate = new Date(`${baseDate}T23:59:59.999Z`);
const dayMs = 24 * 60 * 60 * 1000;
const demoSessions = demoInputs.map(toSession);

// A valid filter can have no results in a particular week. Check its values
// against the entire fixture, including both display modes for app labels.
export function validDemoFilters(params: URLSearchParams) {
  const from = params.get("from");
  const to = params.get("to");
  for (const value of [from, to]) {
    if (!value) continue;
    const date = new Date(value + "T00:00:00Z");
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return false;
  }
  if (from && to && from > to) return false;
  for (const key of ["source", "sourceApp", "repo", "model"] as const) {
    for (const value of params.getAll(key).flatMap(list => list.split(","))) {
      if (filterUsage(demoSessions, { [key]: [value] }).length) continue;
      if (key === "sourceApp" && displaySessions(demoSessions, { splitSourceApps: true }).some(row => row.sourceApp === value)) continue;
      return false;
    }
  }
  return true;
}

export async function readDemoCostAnalysis(filters: UsageFilters = {}, options: AnalysisReadOptions = { pricingMode: "current" }): Promise<CostAnalysisResponse> {
  const weekEndMs = (filters.to ? upperBound(filters.to) : undefined) ?? Date.parse(`${baseDate}T23:59:59.999Z`);
  const displayed = displaySessions(demoSessions, options);
  const sessions = filterUsage(displayed, filters, demoPricing).filter(isDashboardVisibleSession);
  const weeklySessions = filterUsage(displayed, { ...filters, from: new Date(weekEndMs - 14 * dayMs).toISOString(), to: new Date(weekEndMs).toISOString() }, demoPricing).filter(isDashboardVisibleSession);
  const targets = commitScanTargets(sessions);
  return buildCostAnalysis({
    sessions,
    weeklySessions,
    pricing: demoPricing,
    pricingMode: options.pricingMode,
    ...(options.whatIfModel ? { whatIf: { targetModel: options.whatIfModel, compare: options.compare ?? [], replayModels: options.whatIfFrom ?? [] } } : {}),
    weekEndMs,
    commits: { byRepo: new Map(targets.repos.map(({ repoRoot }) => [repoRoot, demoCommits.get(repoRoot) ?? []])), reposConsidered: targets.reposConsidered, reposSkipped: 0, windowHours: 24 },
    now: new Date(weekEndMs),
  });
}

// Seeded commits: sessions that edited files commit a few minutes after they end; research sessions never do, so some spend stays unmatched.
const demoCommits = demoSessions.reduce((commits, session) => {
  if (!session.fileEditCount || !session.endedAt || session.sessionOutcome === "failed") return commits;
  const commit: GitCommit = {
    sha: session.id.replace(/\D/g, "").padEnd(40, "0"),
    committedAtMs: Date.parse(session.endedAt) + 4 * 60_000,
    subject: session.title ?? "Demo commit",
  };
  commits.set(session.repoRoot, [...(commits.get(session.repoRoot) ?? []), commit]);
  return commits;
}, new Map<string, GitCommit[]>());

/** Splits a fixture into evenly timed requests small enough to stay under long-context thresholds. */
function demoRequests(input: DemoSessionInput, start: string): PricingRequest[] {
  const count = Math.max(3, Math.ceil(input.inputTokens / 200_000));
  const part = (total: number, index: number) => Math.floor((total * (index + 1)) / count) - Math.floor((total * index) / count);
  return Array.from({ length: count }, (_value, index) => {
    const request: PricingRequest = {
      model: input.model,
      inputTokens: part(input.inputTokens, index),
      cachedInputTokens: part(input.cachedInputTokens, index),
      outputTokens: part(input.outputTokens, index),
      reasoningTokens: part(input.reasoningTokens, index),
      requestInputTokens: part(input.inputTokens, index),
      timestamp: new Date(Date.parse(start) + ((index + 0.5) / count) * input.durationMinutes * 60_000).toISOString(),
      sourceClient: input.sourceClient,
    };
    request.ordinal = index;
    if (input.sourceClient === "codex" || input.sourceClient === "claude") {
      const retry = index === 1 && !!input.repeatedClusters;
      request.effort = input.durationMinutes > 50 ? "high" : "medium";
      request.signals = {
        effort: request.effort, opaqueCalls: 0,
        reads: input.reads > index ? [input.repo + "/file-" + (retry ? 0 : index)] : [],
        commands: input.commands > index ? [input.repo + "/check-" + (retry ? 0 : index)] : [],
        large: index === 0 && input.tools > 35 ? 1 : 0,
        errors: index === 0 ? input.importantFailures ?? 0 : 0,
        compactions: index === count - 1 && input.durationMinutes > 90 ? 1 : 0,
      };
    }
    if (input.cacheWriteTokens) request.cacheCreationInputTokens = part(input.cacheWriteTokens, index);
    return request;
  });
}

function toSession(input: DemoSessionInput): NormalizedUsage {
  const start = timestamp(input.hour, input.minute, input.dayOffset);
  const end = new Date(new Date(start).getTime() + input.durationMinutes * 60_000).toISOString();
  const repoRoot = `/demo/middle-earth/${input.repo}`;
  const totalTokens = input.inputTokens + input.outputTokens + input.reasoningTokens;
  const importantFailures = input.importantFailures ?? 0;
  const harmlessNonZero = input.harmlessNonZero ?? 0;
  const exploratoryMisses = input.exploratoryMisses ?? 0;
  const repeatedClusters = input.repeatedClusters ?? 0;
  const failedToolCalls = importantFailures + repeatedClusters;
  const nonZeroCommandEvents = importantFailures + harmlessNonZero + exploratoryMisses;
  const pricingRequests = demoRequests(input, start);
  const cost = calculateRequestCostsUsd(pricingRequests, demoPricing, { now: demoDate });

  return {
    id: input.id,
    sourceClient: input.sourceClient,
    sourceApp: input.sourceApp,
    sourceAppRaw: input.sourceAppRaw ?? input.sourceApp.toLowerCase(),
    sourcePath: `/demo/middle-earth/${input.sourceClient}/sessions/${input.id}.jsonl`,
    repoRoot,
    repoName: input.repo,
    cwd: `${repoRoot}/worktree`,
    gitRemoteUrl: `https://example.invalid/middle-earth/${input.repo}.git`,
    gitBranch: input.branch,
    title: input.title,
    startedAt: start,
    endedAt: end,
    model: input.model,
    provider: input.provider,
    durationMs: input.durationMinutes * 60_000,
    rawEventCount: input.tools + input.replies + input.prompts + 8,
    parseStatus: "ok",
    parseErrors: [],
    detectedSurface: input.detectedSurface ?? detectedSurfaceForApp(input.sourceApp),
    surfaceConfidence: "high",
    surfaceReason: "Demo fixture includes an explicit fictional source app.",
    promptTimeline: [
      { role: "user", text: input.title, timestamp: start },
      { role: "assistant", text: demoReply(input.repo, input.edits, importantFailures), timestamp: timestamp(input.hour, Math.min(input.minute + 7, 59), input.dayOffset) },
    ],
    sessionOutcome: input.outcome,
    inputTokens: input.inputTokens,
    cachedInputTokens: input.cachedInputTokens,
    cacheCreationInputTokens: input.cacheWriteTokens,
    pricingRequests,
    outputTokens: input.outputTokens,
    reasoningTokens: input.reasoningTokens,
    reasoningOutputTokens: input.reasoningTokens,
    totalTokens,
    tokenAggregationMethod: "direct_usage",
    tokenConfidence: input.tokenConfidence ?? "high",
    tokenSnapshotCount: Math.max(2, Math.round(input.durationMinutes / 18)),
    estimatedCostUsd: cost,
    messageCount: input.prompts + input.replies,
    rawTokenTotal: totalTokens,
    warnings: input.warnings ?? [],
    userPromptCount: input.prompts,
    assistantMessageCount: input.replies,
    toolCallCount: input.tools,
    shellCommandCount: input.commands,
    failedToolCallCount: failedToolCalls,
    nonZeroCommandEvents,
    importantCommandFailures: importantFailures,
    harmlessNonZeroEvents: harmlessNonZero,
    exploratoryMisses,
    repeatedFailureClusters: repeatedClusters,
    commandIssueSeverity: importantFailures > 1 ? "critical" : importantFailures > 0 ? "warning" : "none",
    commandIssueImpact: importantFailures > 1 ? "high" : importantFailures > 0 ? "medium" : "none",
    topFailureType: input.topFailureType,
    commandIssueSamples: input.issueSamples ?? [],
    fileReadCount: input.reads,
    fileEditCount: input.edits,
  };
}

function detectedSurfaceForApp(sourceApp: string): NormalizedUsage["detectedSurface"] {
  if (sourceApp === "VS Code") return "vscode_extension";
  if (sourceApp === "Terminal") return "terminal_cli";
  if (sourceApp === "Codex app") return "codex_app_cloud";
  if (sourceApp === "Claude Desktop App" || sourceApp === "Antigravity") return "local_agent";
  return "terminal_cli";
}

function timestamp(hour: number, minute: number, dayOffset = 0): string {
  const day = new Date(Date.parse(`${baseDate}T00:00:00.000Z`) + dayOffset * dayMs).toISOString().slice(0, 10);
  return `${day}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`;
}

function demoReply(repo: string, edits: number, importantFailures: number): string {
  if (importantFailures > 0) {
    return `Found the noisy path in ${repo}, separated the risky failures from ordinary exploration, and left a short list of follow-up checks.`;
  }
  if (edits === 0) {
    return `Mapped the spend pattern in ${repo} without changing files, which is exactly the kind of research-only trail RepoSpend should make visible.`;
  }
  return `Updated ${repo} with focused changes and enough local checks to make the token spend easy to explain.`;
}
