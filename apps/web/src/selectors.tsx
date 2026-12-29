import React from "react";
import { CircleDollarSign, FolderGit2, Info, Terminal, TriangleAlert } from "lucide-react";
import { addCostCoverage, isCopilotAliasModel, isLocalCommandSession, isPartlyPriced, isUsableModelPricing, normalizePricingModelId, OPENCODE_FREE_MODELS, resolvePricingForModel, separateProvider, unpricedTokensOf, versionedFallbackModel, type CostGap } from "@repospend/types";
import type {
  AgentFrictionRepo,
  ApiData,
  BreakdownRow,
  BreakdownTab,
  InsightItem,
  ModelPricing,
  PricingContextRule,
  ModelSortKey,
  ModelUsageRow,
  PricingProviderFilter,
  PricingResponse,
  PricingRow,
  QuickSessionFilter,
  RepoCommandTotals,
  RepoCostConcentration,
  RepoModelSpend,
  RepoReviewSession,
  RepoRow,
  RepoSessionQuickFilter,
  RepoSortKey,
  RtkCommand,
  RtkCommandSortKey,
  RtkCoverageGap,
  RtkGain,
  Session,
  SessionDetailTab,
  SessionSortKey,
  SortDirection,
  TokenStats,
  UsageGroup,
  ViewKey,
} from "./app-types";
import type { SessionColumnKey } from "./app-types";
import { defaultSessionColumns, sessionColumnOptions } from "./app-types";
import { costLabel, count, hasCostGap, percent, tokens } from "./format";
import { downloadText, outcomeLabel, sourceLabel, surfaceLabel } from "./ui-utils";

export function importantCommandFailures(session: Session): number {
  return session.importantCommandFailures ?? session.failedToolCallCount ?? 0;
}

// Agent context wrappers that prefix many first prompts but never describe the task.
const contextBlock = /<(environment_context|user_instructions|instructions|system[-_]reminder|turn_aborted|user_action|ide_[a-z_]+)>[\s\S]*?<\/\1>/gi;

/** The untouched title or first prompt, for the expandable original on Session detail. */
export function sessionTitleSource(session: Session): string | undefined {
  const explicit = session.title?.trim();
  if (explicit) return explicit;
  return session.promptTimeline?.find((item) => item.role === "user" && item.text.trim())?.text.trim();
}

/** Readable id without the source prefix: short ids whole, long ones by their most distinctive tail. */
export function sessionShortId(id: string): string {
  // Split Claude rows are `<id>#<day>[#<model>]`; shorten the base and keep the split readable.
  const [base = id, day, model] = id.split("#");
  const bare = base.slice(base.lastIndexOf(":") + 1) || base;
  const short = bare.length <= 24 ? bare
    // UUID-like ids share time-ordered prefixes, so their tail is what tells them apart.
    : /^[0-9a-f-]+$/i.test(bare) ? bare.slice(-8)
    : bare.length <= 40 ? bare : "…" + bare.slice(-16);
  const dayLabel = day && /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
    : day;
  return [short, dayLabel, model].filter(Boolean).join(" · ");
}

/** Full cleaned title. Falls back to a distinct id-based label rather than a shared prefix. */
export function sessionFullTitle(session: Session, fallback?: string): string {
  const source = sessionTitleSource(session);
  const cleaned = source ? cleanSessionTitleText(source) : "";
  return cleaned || fallback || `Untitled session · ${sessionShortId(session.id)}`;
}

/** List preview: cleaned and capped so a pasted essay never becomes a 5,000-pixel row. */
export function sessionDisplayTitle(session: Session, fallback?: string): string {
  return truncateText(sessionFullTitle(session, fallback), 160);
}

/** Surface next to the client badge: "Codex on Terminal" beside Codex only needs "Terminal"; nothing when it repeats the client. */
export function sessionSurfaceLabel(session: Session): string {
  const app = session.sourceApp || surfaceLabel(session.detectedSurface);
  const client = sourceLabel(session.sourceClient);
  if (app === "Unknown" || app === client) return "";
  return app.startsWith(client + " on ") ? app.slice(client.length + 4) : app;
}

/** Dominant model by recorded tokens, with how many others the session used. */
export function sessionModelSummary(session: Session): { model: string | undefined; others: number; mixed: string | undefined } {
  const parts = (session.modelUsage ?? []).filter((part) => part.totalTokens > 0 || part.model);
  if (parts.length <= 1) return { model: session.model ?? parts[0]?.model, others: 0, mixed: undefined };
  const sorted = [...parts].sort((a, b) => b.totalTokens - a.totalTokens);
  const total = sorted.reduce((sum, part) => sum + part.totalTokens, 0);
  return {
    model: sorted[0]?.model ?? session.model,
    others: sorted.length - 1,
    mixed: sorted.map((part) => `${part.model ?? "Unknown"} ${total ? percent(part.totalTokens / total) : ""}`.trim()).join(" · "),
  };
}

export function polishCostLanguage(value: string): string {
  return value
    .replace(/\bSpend is concentrated\b/g, "Estimated API-equivalent cost is concentrated")
    .replace(/\bspend is concentrated\b/g, "estimated API-equivalent cost is concentrated")
    .replace(/\bSpend\b/g, "Estimated API-equivalent cost")
    .replace(/\bspend\b/g, "estimated API-equivalent cost")
    .replace(/\bspent\b/g, "estimated");
}

export function truncateText(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 3)}...` : value;
}

function cleanSessionTitleText(value: string): string {
  const withoutContext = value.replace(contextBlock, " ").trim() || value;
  return withoutContext
    .replace(/```[a-z]*/gi, " ")
    // Only paired or attributed tags are markup; a lone `<button>` or `Promise<void>` is code the title is about.
    .replace(/<([a-z][a-z0-9_-]*)(?:\s[^<>]*)?>([\s\S]*?)<\/\1>/gi, " $2 ")
    .replace(/<[a-z][a-z0-9_-]*\s[^<>]*=[^<>]*>/gi, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(^|\n)[ \t]*(?:#{1,6}|>|[-*+]|\d+\.)[ \t]+/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function relativeTimeLabel(value: string | undefined): string {
  if (!value) return "Unknown";
  const date = new Date(value);
  const timestamp = date.getTime();
  if (Number.isNaN(timestamp)) return value.slice(0, 10);
  const diffMs = Date.now() - timestamp;
  const absMs = Math.abs(diffMs);
  const units: Array<{ label: Intl.RelativeTimeFormatUnit; ms: number }> = [
    { label: "day", ms: 86_400_000 },
    { label: "hour", ms: 3_600_000 },
    { label: "minute", ms: 60_000 },
  ];
  const unit = units.find((item) => absMs >= item.ms) ?? { label: "minute" as const, ms: 60_000 };
  const amount = Math.round(diffMs / unit.ms);
  return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(-amount, unit.label);
}

export function sessionNeedsCommandReview(session: Session): boolean {
  const important = importantCommandFailures(session);
  const nonZero = session.nonZeroCommandEvents ?? important;
  const commandCount = session.shellCommandCount ?? 0;
  const nonZeroRate = commandCount > 0 ? nonZero / commandCount : 0;
  return important > 0
    || (session.repeatedFailureClusters ?? 0) > 0
    || (commandCount >= 4 && nonZeroRate >= 0.5)
    || (session.totalTokens >= 1_000_000 && nonZero > 0)
    || ((session.sessionOutcome === "partial" || session.sessionOutcome === "failed") && nonZero > 0);
}

export function issueImpactLabel(impact: Session["commandIssueImpact"] | undefined): string {
  if (impact === "high") return "High";
  if (impact === "medium") return "Medium";
  if (impact === "low") return "Low";
  return "None";
}

export function rtkHookLabel(status: RtkGain["rtkCodexHookStatus"]): string {
  if (status === "active") return "Active";
  if (status === "not_detected") return "Not detected";
  return "Unknown";
}

export function failureTypeLabel(type: string | undefined): string {
  if (!type) return "None";
  return type
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function strongerImpact(current: Session["commandIssueImpact"] | undefined, next: Session["commandIssueImpact"] | undefined): Session["commandIssueImpact"] {
  const order = { none: 0, low: 1, medium: 2, high: 3 };
  const currentValue = order[current ?? "none"];
  const nextValue = order[next ?? "none"];
  return nextValue > currentValue ? (next ?? "none") : (current ?? "none");
}

export function dominantFailureType(current: string | undefined, next: string | undefined): string | undefined {
  if (!current) return next;
  if (!next) return current;
  return current;
}

export function repoRows(data: ApiData): RepoRow[] {
  return data.repos.map((repo) => ({
    ...repo,
    sessions: repo.sessions ?? data.sessions.filter((session) => session.repoRoot === repo.id),
    fileEditCount: repo.fileEditCount ?? 0,
    failedCommandCount: repo.failedCommandCount ?? 0,
    tokenRoiLabel: repo.tokenRoiLabel ?? "No edits",
    tokenRoiTitle: repo.tokenRoiTitle ?? "Tokens per edit cannot be computed because no file edits were detected for this repo or folder.",
  }));
}

export function repoRowsFromGroup(repo: UsageGroup, sessions: Session[]): RepoRow {
  const fileEditCount = sessions.reduce((sum, session) => sum + (session.fileEditCount ?? 0), 0);
  const failedCommandCount = sessions.reduce((sum, session) => sum + importantCommandFailures(session), 0);
  const tokensPerEdit = fileEditCount > 0 ? Math.round(repo.totalTokens / fileEditCount) : undefined;
  const warnings = [...new Set([...repo.warnings, ...sessions.flatMap((session) => session.warnings), ...repoProductWarnings(repo, sessions)])];
  return {
    ...repo,
    warnings,
    fileEditCount,
    failedCommandCount,
    tokenRoiLabel: tokensPerEdit === undefined ? "No edits" : `${tokens(tokensPerEdit)} / edit`,
    tokenRoiTitle: tokensPerEdit === undefined
      ? "Tokens per edit cannot be computed because no file edits were detected for this repo or folder."
      : "Tokens per edit estimates how much token volume was used for each detected file edit. Lower is usually more efficient.",
  };
}

export function modelUsageRows(data: ApiData): ModelUsageRow[] {
  const repos = repoRows(data);
  return data.models.filter((model) => model.sessionCount > 0 || model.totalTokens > 0 || model.estimatedCostUsd !== undefined).map((model) => {
    const sessions = data.sessions.filter((session) => {
      const models = session.modelUsage?.length ? session.modelUsage.map((entry) => entry.model ?? "unknown-model") : [session.model ?? "unknown-model"];
      return models.includes(model.id);
    });
    const topRepo = repos
      .map((repo) => ({
        repo,
        cost: sessions.filter((session) => session.repoRoot === repo.id).reduce((sum, session) => sum + (modelSliceTotals(session, model.id).cost ?? 0), 0),
        tokens: sessions.filter((session) => session.repoRoot === repo.id).reduce((sum, session) => sum + modelSliceTotals(session, model.id).tokens, 0),
      }))
      .filter((item) => item.tokens > 0 || item.cost > 0)
      .sort((a, b) => b.cost - a.cost || b.tokens - a.tokens)[0]?.repo;
    const latestSession = recentSessions(sessions)[0];
    return {
      ...model,
      providerLabel: modelProviderLabel(model.id),
      cacheRate: model.inputTokens > 0 ? model.cachedInputTokens / model.inputTokens : 0,
      averageCostUsd: model.estimatedCostUsd !== undefined && !hasCostGap(model) && model.sessionCount > 0 ? model.estimatedCostUsd / model.sessionCount : undefined,
      topRepo,
      latestSession,
    };
  }).sort((a, b) => nullableNumber(b.estimatedCostUsd) - nullableNumber(a.estimatedCostUsd) || b.totalTokens - a.totalTokens || a.label.localeCompare(b.label));
}

// Cost/token totals for just one model inside a session. Sessions with per-model
// slices contribute only the matching slice; sessions without a breakdown fall back
// to whole-session totals.
function modelSliceTotals(session: Session, modelId: string): { cost: number | undefined; tokens: number } {
  if (session.modelUsage?.length) {
    const slices = session.modelUsage.filter((entry) => (entry.model ?? "unknown-model") === modelId);
    return {
      cost: slices.some((entry) => entry.estimatedCostUsd !== undefined) ? slices.reduce((sum, entry) => sum + (entry.estimatedCostUsd ?? 0), 0) : undefined,
      tokens: slices.reduce((sum, entry) => sum + entry.totalTokens, 0),
    };
  }
  return { cost: session.estimatedCostUsd, tokens: session.totalTokens };
}

export function modelProviderLabel(model: string): string {
  const provider = pricingProvider(model);
  if (provider === "openai") return "OpenAI";
  if (provider === "claude") return "Claude";
  if (provider === "google") return "Google";
  if (provider === "copilot") return "GitHub Copilot";
  return "Custom";
}

type DashboardAction = { label: string; detail: string; icon: React.ReactElement; tone: "attention" | "good" | "neutral"; view: ViewKey; repoId?: string; sessionId?: string; sessionTab?: SessionDetailTab };

export function topDashboardActions(data: ApiData): DashboardAction[] {
  const actions: DashboardAction[] = [];
  const topIssueSession = [...data.sessions].sort((a, b) => importantCommandFailures(b) - importantCommandFailures(a) || b.totalTokens - a.totalTokens)[0];
  const byTokens = [...data.repos].sort((a,b) => b.totalTokens - a.totalTokens);
  const topRepo = byTokens[0];
  const gaps = data.sessions.filter((session) => unpricedTokensOf(session) > 0);
  if (topIssueSession && importantCommandFailures(topIssueSession) > 0) {
    actions.push({
      label: "Review possible failed commands",
      detail: `${count(importantCommandFailures(topIssueSession), "flagged command")} in ${topIssueSession.repoName}`,
      icon: <TriangleAlert />,
      tone: "attention",
      view: "commands",
      sessionId: topIssueSession.id,
      sessionTab: "files",
    });
  }
  if (topRepo) {
    actions.push({
      label: "Repository concentration",
      detail: `${topRepo.label} accounts for ${(100*topRepo.totalTokens/Math.max(1,data.summary.totalTokens)).toFixed(1)}% of tokens in this view`,
      icon: <FolderGit2 />,
      tone: "neutral",
      view: "repoDetail",
      repoId: topRepo.id,
    });
  }
  if (gaps.length > 0) {
    actions.push({
      label: "Check pricing coverage",
      detail: `${count(gaps.length, "session")} ${gaps.length === 1 ? "has" : "have"} ${tokens(gaps.reduce((sum, session) => sum + unpricedTokensOf(session), 0))} that can't be priced`,
      icon: <CircleDollarSign />,
      tone: "attention",
      view: "settings",
    });
  }
  if (actions.length < 3 && data.health.attentionCount > 0) {
    actions.push({
      label: "Review data quality",
      detail: `${count(data.health.attentionCount, "attention item")} in the current filter`,
      icon: <Info />,
      tone: "attention",
      view: "insights",
    });
  }
  const largest = data.sessions.reduce<Session|undefined>((best,s)=>!best||s.totalTokens>best.totalTokens?s:best,undefined);
  if (actions.length < 3 && largest && largest.totalTokens>0 && largest.id!==actions[0]?.sessionId) {
    actions.push({
      label: "Largest session",
      sessionId:largest.id,
      detail: `${largest.repoName} · ${tokens(largest.totalTokens)} · ${costLabel(largest)}`,
      icon: <Terminal />,
      tone: "good",
      view: "sessions",
    });
  }
  return actions.slice(0, 3);
}

export function repoCostConcentration(repo: RepoRow, sessions: Session[]): RepoCostConcentration {
  const knownCostSessions = topSessions(sessions.filter((session) => session.estimatedCostUsd !== undefined), true);
  const totalCost = repo.estimatedCostUsd ?? knownCostSessions.reduce((sum, session) => sum + (session.estimatedCostUsd ?? 0), 0);
  const topSessionCost = knownCostSessions[0]?.estimatedCostUsd;
  const topThree = knownCostSessions.slice(0, 3);
  const topThreeCostValue = topThree.reduce((sum, session) => sum + (session.estimatedCostUsd ?? 0), 0);
  const topSessionShare = totalCost > 0 && topSessionCost !== undefined ? topSessionCost / totalCost : 0;
  const topThreeShare = totalCost > 0 ? topThreeCostValue / totalCost : 0;
  return {
    topSessionCost,
    topSessionShare,
    topThreeCost: topThree.length ? Number(topThreeCostValue.toFixed(6)) : undefined,
    topThreeShare,
    topSessions: knownCostSessions.length ? topThree : topSessions(sessions, false).slice(0, 3),
    extreme: topSessionShare >= 0.5,
  };
}

export function topSessionsToReview(sessions: Session[], repo: RepoRow): RepoReviewSession[] {
  const picks = new Map<string, RepoReviewSession>();
  const add = (session: Session | undefined, reason: string) => {
    if (!session) return;
    const existing = picks.get(session.id);
    picks.set(session.id, { session, reason: existing ? `${existing.reason}; ${reason.toLowerCase()}` : reason });
  };
  const costSorted = topSessions(sessions, sessions.some((session) => session.estimatedCostUsd !== undefined));
  add(costSorted[0], "Highest estimated cost");
  add([...sessions].sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0))[0], "Longest duration");
  add(sessions.find((session) => session.sessionOutcome === "partial" || session.sessionOutcome === "failed"), "Partial or failed outcome");
  const failure = [...sessions].sort((a, b) => importantCommandFailures(b) - importantCommandFailures(a))[0];
  if (failure && importantCommandFailures(failure) > 0) add(failure, "Possible failed commands");
  const tokenOutlier = [...sessions].sort((a, b) => b.totalTokens - a.totalTokens)[0];
  if (tokenOutlier && isTokenOutlier(tokenOutlier, sessions)) add(tokenOutlier, "Unusual token volume");
  return [...picks.values()]
    .filter(({ session }) => session.totalTokens > 0 || session.estimatedCostUsd !== undefined || session.durationMs !== undefined || sessionNeedsCommandReview(session))
    .sort((a, b) => reviewReasonPriority(a.reason) - reviewReasonPriority(b.reason) || nullableNumber(b.session.estimatedCostUsd) - nullableNumber(a.session.estimatedCostUsd))
    .slice(0, Math.min(6, Math.max(repo.sessionCount, 0)));
}

export function reviewReasonPriority(reason: string): number {
  if (reason.includes("Highest")) return 0;
  if (reason.includes("Command")) return 1;
  if (reason.includes("Partial")) return 2;
  if (reason.includes("Unusual")) return 3;
  return 4;
}

export function isTokenOutlier(session: Session, sessions: Session[]): boolean {
  if (session.totalTokens >= 1_000_000) return true;
  const average = sessions.length ? sessions.reduce((sum, item) => sum + item.totalTokens, 0) / sessions.length : 0;
  return average > 0 && session.totalTokens >= average * 2.5;
}

export function repoModelBreakdown(sessions: Session[], repo: RepoRow): RepoModelSpend[] {
  const rows = new Map<string, RepoModelSpend>();
  const totalCost = repo.estimatedCostUsd ?? sessions.reduce((sum, session) => sum + (session.estimatedCostUsd ?? 0), 0);
  for (const session of sessions) {
    // Sessions with request-level attribution contribute each model's own slice;
    // sessions without a breakdown fall back to the session-level model and totals.
    for (const slice of session.modelUsage?.length ? session.modelUsage : [session]) {
      const id = slice.model ?? "unknown-model";
      const row = rows.get(id) ?? { id, label: slice.model ?? "Model not recorded", sessionCount: 0, totalTokens: 0, estimatedCostUsd: undefined, knownCostSessions: 0, unknownCostSessions: 0, costShare: 0 };
      row.sessionCount += 1;
      row.totalTokens += slice.totalTokens;
      addCostCoverage(row, slice);
      rows.set(id, row);
    }
  }
  return [...rows.values()]
    .map((row) => ({ ...row, costShare: totalCost > 0 && row.estimatedCostUsd !== undefined ? row.estimatedCostUsd / totalCost : 0 }))
    .sort((a, b) => nullableNumber(b.estimatedCostUsd) - nullableNumber(a.estimatedCostUsd) || b.totalTokens - a.totalTokens);
}

export type DailyCostRow = { id: string; label: string; estimatedCostUsd: number | null; totalTokens: number; sessionCount: number; unknownCostSessions: number; unpricedTokens?: number };

// null cost = sessions ran but none were priced (charts draw a gap); 0 on a filled calendar day = no activity.
export function repoDailyBreakdown(sessions: Session[], days?: UsageGroup[]): DailyCostRow[] {
  // Server-provided days are split by request time; the session-start fallback is for responses without them.
  const rows = days
    ? days.map((day) => ({ id: day.id, label: day.label, estimatedCostUsd: day.knownCostSessions > 0 ? day.estimatedCostUsd ?? null : null, totalTokens: day.totalTokens, sessionCount: day.sessionCount, unknownCostSessions: day.unknownCostSessions, ...(day.unpricedTokens ? { unpricedTokens: day.unpricedTokens } : {}) }))
    : [...sessions.reduce((map, session) => {
      const id = (session.startedAt ?? session.endedAt ?? "Unknown").slice(0, 10);
      const row = map.get(id) ?? { id, label: id, estimatedCostUsd: null, totalTokens: 0, sessionCount: 0, unknownCostSessions: 0 };
      if (session.estimatedCostUsd === undefined) row.unknownCostSessions += 1;
      else row.estimatedCostUsd = Number(((row.estimatedCostUsd ?? 0) + session.estimatedCostUsd).toFixed(6));
      if (unpricedTokensOf(session)) row.unpricedTokens = (row.unpricedTokens ?? 0) + unpricedTokensOf(session);
      row.totalTokens += session.totalTokens;
      row.sessionCount += 1;
      return map.set(id, row);
    }, new Map<string, DailyCostRow>()).values()];
  return fillDayGaps(rows.sort((a, b) => a.id.localeCompare(b.id)), (id) => ({ id, label: id, estimatedCostUsd: 0, totalTokens: 0, sessionCount: 0, unknownCostSessions: 0 }));
}

const isoDay = /^\d{4}-\d{2}-\d{2}$/;

/** Inserts empty calendar days between sorted YYYY-MM-DD rows so charts space dates honestly. */
export function fillDayGaps<T extends { id: string }>(rows: T[], empty: (id: string) => T): T[] {
  const days = rows.filter((row) => isoDay.test(row.id));
  // shortcut: spans over 800 days keep active-day spacing for the whole axis instead of thousands of points.
  if (days.length > 1 && (Date.parse(days.at(-1)!.id) - Date.parse(days[0]!.id)) / 86_400_000 > 800) return rows;
  const filled: T[] = [];
  for (const row of rows) {
    const previous = filled.at(-1);
    if (previous && isoDay.test(previous.id) && isoDay.test(row.id)) {
      for (let id = nextIsoDay(previous.id); id < row.id; id = nextIsoDay(id)) filled.push(empty(id));
    }
    filled.push(row);
  }
  return filled;
}

function nextIsoDay(id: string): string {
  const date = new Date(`${id}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function repoCommandTotals(sessions: Session[]): RepoCommandTotals {
  return {
    important: sessions.reduce((sum, session) => sum + importantCommandFailures(session), 0),
    harmless: sessions.reduce((sum, session) => sum + (session.harmlessNonZeroEvents ?? 0) + (session.exploratoryMisses ?? 0), 0),
    repeated: sessions.reduce((sum, session) => sum + (session.repeatedFailureClusters ?? 0), 0),
  };
}

export function repoDiagnosisSentence(repo: RepoRow, sessions: Session[], concentration: RepoCostConcentration, topModel: RepoModelSpend | undefined): string {
  const parts: string[] = [];
  if (concentration.extreme) {
    parts.push("Most estimated API-equivalent cost came from one expensive session");
  } else if (topModel) {
    parts.push(`Most estimated API-equivalent cost is driven by ${topModel.label}`);
  } else {
    parts.push("Estimated API-equivalent cost is spread across the loaded sessions");
  }
  if (topModel && concentration.extreme) parts.push(`running ${topModel.label}`);
  const commandText = repo.failedCommandCount > 0 ? `${count(repo.failedCommandCount, "possible failed command")} were detected` : "No possible failed commands were detected";
  const fileText = repo.fileEditCount > 0
    ? "File path analysis is limited because this log format may not include stable file paths"
    : "No file edits were detected in this filtered view";
  if (!sessions.length) return "No sessions matched this repo or folder in the current filters.";
  return `${parts.join(" ")}. ${commandText}. ${fileText}.`;
}

export function tokenIntensityInterpretation(repo: RepoRow): string {
  if (repo.fileEditCount <= 0) return "No file edits detected";
  const value = repo.totalTokens / repo.fileEditCount;
  if (value >= 1_000_000) return "High token use per file edit";
  if (value <= 100_000) return "Low token use per file edit";
  return "Moderate token use per file edit";
}

export function repoCostDriverExplanation(repo: RepoRow, topModel: RepoModelSpend | undefined): string {
  if (repo.estimatedCostUsd === undefined) return "API-equivalent cost is unavailable because this repo or folder is missing pricing coverage or token splits.";
  const gap = repo.unpricedTokens ? ` The cost is a known subtotal: ${tokens(repo.unpricedTokens)} can't be priced.` : "";
  if (topModel && topModel.costShare >= 0.5) {
    return `${topModel.label} is the main cost driver at ${costLabel(topModel)} across ${count(topModel.sessionCount, "session")}, representing ${percent(topModel.costShare)} of known repo cost.${gap}`;
  }
  const dominantToken = [
    { label: "input", value: repo.inputTokens },
    { label: "cached input", value: repo.cachedInputTokens },
    { label: "output", value: repo.outputTokens },
    { label: "reasoning", value: repo.reasoningTokens },
  ].sort((a, b) => b.value - a.value)[0] ?? { label: "tokens", value: repo.totalTokens };
  return `No single model dominates known cost. The largest token bucket is ${dominantToken.label} at ${tokens(dominantToken.value)}.${gap}`;
}

export function agentFrictionRepos(sessions: Session[]): AgentFrictionRepo[] {
  const groups = new Map<string, AgentFrictionRepo>();
  for (const session of sessions) {
    const importantFailures = importantCommandFailures(session);
    const harmlessNonZeroEvents = (session.harmlessNonZeroEvents ?? 0) + (session.exploratoryMisses ?? 0);
    const repeatedFailureClusters = session.repeatedFailureClusters ?? 0;
    if (importantFailures === 0 && harmlessNonZeroEvents === 0 && repeatedFailureClusters === 0) continue;
    const existing = groups.get(session.repoRoot) ?? {
      repoRoot: session.repoRoot,
      repoName: session.repoName,
      importantFailures: 0,
      harmlessNonZeroEvents: 0,
      repeatedFailureClusters: 0,
      sessionsNeedingReview: 0,
      topFailureType: undefined,
      impact: "none",
      totalTokens: 0,
      estimatedCostUsd: undefined,
      knownCostSessions: 0,
      unknownCostSessions: 0,
    };
    existing.importantFailures += importantFailures;
    existing.harmlessNonZeroEvents += harmlessNonZeroEvents;
    existing.repeatedFailureClusters += repeatedFailureClusters;
    existing.sessionsNeedingReview += sessionNeedsCommandReview(session) ? 1 : 0;
    existing.totalTokens += session.totalTokens;
    existing.topFailureType = dominantFailureType(existing.topFailureType, session.topFailureType);
    existing.impact = strongerImpact(existing.impact, session.commandIssueImpact);
    addCostCoverage(existing, session);
    groups.set(session.repoRoot, existing);
  }
  return [...groups.values()].sort((a, b) => b.importantFailures - a.importantFailures || b.repeatedFailureClusters - a.repeatedFailureClusters || b.totalTokens - a.totalTokens);
}

/** Cost of one repo's sessions that need command review, so a recommendation never quotes other repos' spend. */
export function repoReviewCost(sessions: Session[], repoRoot: string) {
  return sessionCostTotal(sessions.filter((session) => session.repoRoot === repoRoot && sessionNeedsCommandReview(session)));
}

export function repoProductWarnings(repo: UsageGroup, sessions: Session[]): string[] {
  const warnings: string[] = [];
  if (sessions.some((session) => (session.fileEditCount ?? 0) === 0 && session.totalTokens >= 1_000_000)) warnings.push("high-token no-edit");
  if (sessions.some((session) => importantCommandFailures(session) > 0)) warnings.push("command issues");
  if (repo.estimatedCostUsd === undefined && repo.totalTokens > 0) warnings.push("unknown pricing");
  if (repo.inputTokens > 0 && repo.cachedInputTokens / repo.inputTokens < 0.1) warnings.push("low cache rate");
  return warnings;
}

export function sessionBadges(session: Session): string[] {
  const badges: string[] = [];
  const outcome = outcomeLabel(session.sessionOutcome);
  if (importantCommandFailures(session) > 0) badges.push("Possible failed command");
  if (session.totalTokens >= 1_000_000) badges.push("High token");
  if ((session.fileEditCount ?? 0) === 0 && outcome !== "No edits") badges.push("No edits");
  if (session.warnings.includes("repo_unverified_no_git_root")) badges.push("Unknown repo/folder");
  if ((session.detectedSurface ?? "unknown") === "unknown") badges.push("Unknown surface");
  if ((session.fileEditCount ?? 0) > 0) badges.push("Files edited");
  badges.push(outcome);
  if (session.estimatedCostUsd === undefined && session.totalTokens > 0) badges.push("Unknown pricing");
  if (isPartlyPriced(session)) badges.push("Partial pricing");
  if (session.warnings.includes("claude_synthetic_zero_usage")) badges.push("Synthetic usage marker");
  if (isLocalCommandSession(session)) badges.push("Local commands only");
  if (session.warnings.includes("missing_token_breakdown")) badges.push("Unknown tokens");
  return [...new Set(badges)].filter((badge) => badge && badge !== "Unknown");
}

export function readableWarning(warning: string): string {
  const normalized = warning.toLowerCase();
  if (normalized === "unknown_request_context") return "This session lacks per-request input lengths, so context-tier pricing cannot be determined. Adding model rates or rescanning the same records will not recover those lengths.";
  if (normalized.startsWith("unknown_pricing_model:")) return `A request used ${warning.slice("unknown_pricing_model:".length)}, which needs a usable rate in Settings.`;
  if (normalized === "expensive_session_concentration") return "Cost concentration is very high. One session accounts for most of this repo or folder’s estimated cost.";
  if (normalized === "failed commands" || normalized === "command issues") return "Possible failed commands were detected in this repo or folder.";
  if (normalized === "repo_unverified_no_git_root") return "Repo/folder grouping is unverified because no Git root was detected.";
  if (normalized === "copilot_missing_cwd") return "GitHub Copilot did not include a local workspace path, so the session is grouped under Unknown repo/folder.";
  if (normalized === "claude_synthetic_zero_usage") return "Claude only persisted a synthetic zero-usage marker for this session, so the real model and token counts are unavailable locally.";
  if (normalized === "claude_local_commands_only") return "This session only ran Claude Code commands such as /usage. It made no model request, so it has no tokens and costs $0.";
  if (normalized === "claude_session_split_by_activity_day") return "Claude activity crossed day or model boundaries, so RepoSpend split it for more accurate daily totals.";
  if (normalized === "unknown_pricing" || normalized === "unknown_cost") return "Some usage cannot be priced because token splits or pricing coverage are missing. Known costs leave it out.";
  if (normalized === "missing_token_breakdown") return "Some sessions are missing detailed token breakdowns.";
  if (normalized === "partial_token_breakdown") return "Some turns recorded only a token total, without an input and output split, so they can't be priced.";
  if (normalized === "low_cache_rate") return "Cache reuse is low, so input tokens may be driving more estimated cost.";
  if (normalized === "output_heavy_sessions") return "Output tokens are unusually high compared with total token volume.";
  if (normalized === "high-token no-edit") return "A high-token session had no detected file edits.";
  if (normalized === "duplicate_or_stale_token_snapshots_skipped") return "Duplicate or stale token snapshots were skipped while counting tokens.";
  if (normalized.startsWith("free_model:")) return `${warning.split(":").slice(2).join(":")} is a free OpenCode model, so its OpenCode requests cost $0.`;
  if (normalized.startsWith("local_zero:")) return `You set ${warning.slice("local_zero:".length)} to $0 in Settings, so those requests cost $0.`;
  if (normalized.startsWith("inherited_pricing:")) {
    const [, model, rateModel] = warning.split(":");
    return `${model} uses the ${rateModel} rate card.`;
  }
  if (normalized.startsWith("codex_damaged_copy_skipped:")) return `A compressed copy of this session is damaged, so RepoSpend read another copy. The newest activity may be missing. Damaged file: ${warning.slice("codex_damaged_copy_skipped:".length)}`;
  if (normalized === "codex_cumulative_checkpoint_without_request_detail") return "Codex recorded cumulative usage without matching request details. Totals include only the requests that could be identified.";
  if (normalized === "token_direct_usage_ignored_after_cumulative_snapshot") return "Direct token usage was ignored after a cumulative snapshot to avoid double counting.";
  if (normalized.startsWith("invalid_token_snapshots")) return "Invalid token snapshots were skipped while counting tokens.";
  if (normalized === "copilot_partial_token_breakdown") return "GitHub Copilot exposed a partial token breakdown for this session.";
  if (normalized === "copilot_duplicate_session_merged") return "Duplicate GitHub Copilot session fragments were merged.";
  if (normalized === "unknown_fast_mode_pricing") return "This session includes fast-mode turns without a confirmed rate. Its API-equivalent cost leaves them out.";
  if (normalized === "model_inferred_from_import_source") return "Model name was inferred from local import metadata.";
  return warning.replaceAll("_", " ");
}

export function unpricedModelsFromWarnings(warnings: string[]): string[] {
  return [...new Set(warnings.filter((warning) => warning.startsWith("unknown_pricing_model:")).map((warning) => warning.slice("unknown_pricing_model:".length)).filter(Boolean))];
}

/** Model ids whose draft rates differ from the saved table (added, removed or edited). */
export function changedPricingModels(draft: Record<string, ModelPricing>, saved: Record<string, ModelPricing>): string[] {
  const rates = (pricing: ModelPricing | undefined) => JSON.stringify(Object.entries(pricing ?? {}).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)));
  return [...new Set([...Object.keys(draft), ...Object.keys(saved)])].filter((model) => rates(draft[model]) !== rates(saved[model])).sort();
}

/** A draft that matches the saved table is dropped, so a later table (after a save or local data reset) can't be overwritten by it. Edits during a save are kept. */
export function nextPricingDraft(next: Record<string, ModelPricing>, saved: Record<string, ModelPricing>, saving: boolean): Record<string, ModelPricing> | null {
  return !saving && changedPricingModels(next, saved).length === 0 ? null : next;
}

export function pricingEditModel(model: string, draft: Record<string, ModelPricing>): string {
  if (Object.hasOwn(draft, model)) return model;
  const normalized = normalizePricingModelId(model);
  if (Object.hasOwn(draft, normalized)) return normalized;
  const inheritsHaiku = /^claude-haiku-5-5(?:$|[-.@[])/.test(normalized) || versionedFallbackModel(normalized, Object.keys(draft)) === "claude-haiku-5-5";
  return !normalized.includes("fast-mode") && !normalized.includes("-long-context") && inheritsHaiku ? "claude-haiku-5-5" : model;
}

/** The first rule for a card is the direct API's; GitHub Copilot can use the same card from a lower size. */
export function longContextCardLabel(model: string, contextRules: PricingContextRule[] = []): string {
  const threshold = contextRules.find((rule) => rule.longContextModel === model)?.thresholdInputTokens;
  return threshold ? `Rate card for requests above ${threshold / 1000}K input tokens` : "Rate card for long requests";
}

export function pricingRowNote(row: PricingRow, draft: Record<string, ModelPricing>, defaults?: Record<string, ModelPricing>, contextRules?: PricingContextRule[]): string | undefined {
  const target = pricingEditModel(row.model, draft);
  // Prefer the engine's base→long-context mapping (serialized in the pricing
  // response): alias bases such as gpt-5.6 price at gpt-5.6-sol-long-context,
  // which a `${target}-long-context` naming heuristic would miss.
  const sourceModel = resolvePricingForModel(target, draft).sourceModel;
  const rule = contextRules?.find((candidate) => candidate.baseModel === sourceModel);
  const longContextModel = rule?.longContextModel ?? `${target}-long-context`;
  if (rule && target === row.model && row.model !== rule.baseModel) {
    // Inherited GPT variant (dated snapshot, compact date, provider prefix) whose
    // edit target is its own exact ID: current rates come from the canonical base
    // card, but editing writes a separate flat exact-ID card — say both.
    const baseFlat = Boolean(defaults && draft[rule.baseModel] && defaults[rule.baseModel]
      && !samePricingRow(draft[rule.baseModel], defaults[rule.baseModel])
      && samePricingRow(draft[rule.longContextModel], defaults[rule.longContextModel]));
    return `Uses ${rule.baseModel} pricing · ${baseFlat ? "custom flat" : "tiered"} · editing creates a flat exact-ID card`;
  }
  if (target === "claude-haiku-5-5" || Object.hasOwn(draft, longContextModel)) {
    // Mirrors the GPT-only canonical flat-override rule in requestContextPricing: a
    // customized base card with an untouched bundled long-context card is priced flat
    // at every request size, so "tiered" would be untruthful. Haiku is excluded — its
    // base and long-context cards stay independently tiered.
    if (target !== "claude-haiku-5-5" && defaults && !samePricingRow(draft[target], defaults[target]) && samePricingRow(draft[longContextModel], defaults[longContextModel])) {
      return "Custom flat card · long-context card not applied";
    }
    return "Tiered by request length · edits shared base card";
  }
  if (row.model !== "claude-haiku-5-5-long-context" && defaults) {
    // A long-context card is "not applied" only when every base that maps to it is
    // an intentional custom flat card — one untouched base still uses the tier.
    const baseModels = contextRules
      ? contextRules.filter((candidate) => candidate.longContextModel === row.model).map((candidate) => candidate.baseModel)
      : row.model.endsWith("-long-context") ? [row.model.slice(0, -"-long-context".length)] : [];
    const everyBaseFlat = baseModels.length > 0 && baseModels.every((base) => draft[base] && !samePricingRow(draft[base], defaults[base]));
    if (everyBaseFlat && samePricingRow(draft[row.model], defaults[row.model])) {
      return "Not applied while the base card is a custom flat card";
    }
  }
  if (target !== row.model) return `Edits shared ${target} card`;
  if (Object.hasOwn(draft, row.model) && versionedFallbackModel(row.model, ["claude-haiku-5-5"]) === "claude-haiku-5-5") return "Explicit custom card · flat rates";
  // An own-row card that is neither bundled nor a mapped base is a standalone flat card.
  if (Object.hasOwn(draft, row.model) && defaults && !Object.hasOwn(defaults, row.model)) return "Explicit custom card · flat rates";
  return row.inherited && row.sourceModel ? `Uses ${row.sourceModel} pricing` : undefined;
}

function samePricingRow(left: ModelPricing | undefined, right: ModelPricing | undefined): boolean {
  if (!left || !right) return left === right;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)] as Array<keyof ModelPricing>);
  return [...keys].every((key) => left[key] === right[key]);
}

export function usedPricingModels(draft: Record<string, ModelPricing>, modelIds: string[], warningModels: string[] = [], contextRules?: PricingContextRule[]): Set<string> {
  const used = new Set([...modelIds, ...warningModels]);
  for (const model of [...used]) {
    const target = pricingEditModel(model, draft);
    const canonical = resolvePricingForModel(target, draft).sourceModel;
    const rules = contextRules?.filter((candidate) => candidate.baseModel === canonical);
    if (rules?.length) {
      for (const rule of rules) if (Object.hasOwn(draft, rule.longContextModel)) used.add(rule.longContextModel);
    } else if (target === "claude-haiku-5-5" || Object.hasOwn(draft, `${target}-long-context`)) {
      used.add(`${target}-long-context`);
    }
  }
  return used;
}

export function pricingGapReason(session: Session, draft: Record<string, ModelPricing>): "missingPrice" | "missingTokenDetail" | "missingModel" | "other" {
  if (session.warnings.some((warning) => ["unknown_request_context", "missing_token_breakdown", "partial_token_breakdown", "unknown_cost", "cursor_cost_not_estimated_from_prompt_tokens", "copilot_partial_token_breakdown"].includes(warning))
    || !(session.inputTokens > 0 || session.cachedInputTokens > 0 || (session.cacheCreationInputTokens ?? 0) > 0 || session.outputTokens > 0 || session.reasoningTokens > 0)) return "missingTokenDetail";
  const model = session.model?.trim();
  if (!model || model === "unknown-model") return "missingModel";
  if (unpricedModelsFromWarnings(session.warnings).length) return "missingPrice";
  return isUsableModelPricing(resolvePricingForModel(model, draft).pricing) ? "other" : "missingPrice";
}

export function pricingRows(draft: Record<string, ModelPricing>, models: UsageGroup[], warningModels: string[] = []): PricingRow[] {
  const usedModels = [...models.map((model) => model.id), ...warningModels].filter((model) => model !== "unknown-model");
  const modelNames = [...new Set([...usedModels, ...Object.keys(draft).sort()])];
  return modelNames.map((model) => {
    const resolution = resolvePricingForModel(model, draft);
    const editModel = pricingEditModel(model, draft);
    const ownPricing = draft[editModel];
    return { model, ...resolution, ...(ownPricing ? { pricing: ownPricing, sourceModel: editModel, inherited: editModel !== model } : {}) };
  });
}

export function pricingProvider(model: string): Exclude<PricingProviderFilter, "all"> {
  const normalized = model.toLowerCase();
  if (normalized.includes("claude")) return "claude";
  if (normalized.includes("gemini")) return "google";
  if (isCopilotAliasModel(normalized) || normalized.startsWith("mai-code-")) return "copilot";
  if (normalized.startsWith("gpt-") || normalized.startsWith("o1") || normalized.startsWith("o3") || normalized.startsWith("o4") || normalized.startsWith("codex") || normalized.includes("openai")) return "openai";
  return "custom";
}

export function pricingMissing(row: PricingRow): boolean {
  return !isUsableModelPricing(row.pricing);
}

/** Models with at least one OpenCode free-model request in the scan (`free_model:opencode:<model>`). */
export function freeModelsFromWarnings(warnings: string[]): string[] {
  return [...new Set(warnings.filter((warning) => warning.startsWith("free_model:opencode:")).map((warning) => warning.slice("free_model:opencode:".length)).filter(Boolean))];
}

/** A model with no rate that the scan priced as an OpenCode free model and never left unpriced. */
export function pricingFree(row: PricingRow, warningModels: string[], freeModels: string[]): boolean {
  return pricingMissing(row) && OPENCODE_FREE_MODELS.includes(row.model) && freeModels.includes(row.model) && !warningModels.includes(row.model);
}

/** Provider/model rows the user set to $0 and the scan applied (`local_zero:<provider>/<model>`). */
export function localZeroKeysFromWarnings(warnings: string[]): string[] {
  return [...new Set(warnings.filter((warning) => warning.startsWith("local_zero:")).map((warning) => warning.slice("local_zero:".length)))];
}

const LOCAL_PROVIDERS = new Set(["ollama", "lmstudio", "lm-studio", "llama.cpp", "llamacpp", "llama-cpp", "llama-server", "llamafile", "vllm", "sglang", "localai", "mlx", "mlx-lm", "koboldcpp", "jan", "gpt4all"]);

/** Servers people run themselves. Any other provider may bill for usage, so Settings never suggests $0 for it. */
export function isLocalProvider(provider: string): boolean {
  return LOCAL_PROVIDERS.has(provider);
}

/** How often the scan used a pricing row, without a number when the scan has none for it. */
export function pricingRowUsage(model: string, used: ReadonlySet<string>, models: Pick<UsageGroup, "id" | "sessionCount">[], sessions: Pick<Session, "warnings">[]): string {
  const key = model.toLowerCase();
  const sessionCount = models.find((group) => group.id === model)?.sessionCount
    ?? (key.includes("/") ? sessions.filter((session) => session.warnings.includes(`local_zero:${key}`)).length : 0);
  if (sessionCount) return `${count(sessionCount, "session")} in current scan`;
  if (used.has(model)) return "Used in current scan";
  const provider = separateProvider(key.slice(0, Math.max(0, key.indexOf("/"))));
  return provider ? `Applies to ${provider} requests only` : "Unused in current scan";
}

/** Separate providers, such as a local server, that ran a model without a rate, or at a rate that came from the model name. */
export function zeroRateProviders(sessions: Session[]): Map<string, string[]> {
  const providers = new Map<string, string[]>();
  for (const session of sessions) for (const slice of session.modelUsage ?? []) {
    const found = [...(slice.unpricedProviders ?? []), ...(slice.pricedProviders ?? [])];
    if (!slice.model || !found.length) continue;
    const model = slice.model.toLowerCase();
    providers.set(model, [...new Set([...(providers.get(model) ?? []), ...found])]);
  }
  return providers;
}

export function compactModelLabel(model: string): string {
  return model.length > 28 ? `${model.slice(0, 25)}...` : model;
}

export function sourceImportedSessions(data: ApiData, sourceId: Session["sourceClient"]): number {
  return data.sourceStats
    .filter((source) => source.sourceId === sourceId)
    .reduce((sum, source) => sum + (source.sessionsImported ?? 0), 0);
}

export function cursorSourceEnabled(data: ApiData | null | undefined): boolean {
  return data?.config.experimentalSources?.cursor === true;
}

export function sourceHomePath(source: ApiData["sourceStats"][number]): string {
  return source.homePath ?? source.codexHome ?? source.claudeHome ?? source.cursorHome ?? source.copilotHome ?? "Unknown";
}

export function sourcePrimaryDataFound(source: ApiData["sourceStats"][number]): boolean {
  return Boolean(source.stateExists || source.sessionsExists || source.projectsExists || source.historyExists || source.otelExists || (source.otelFileCount ?? 0) > 0 || (source.databaseFileCount ?? 0) > 0);
}

export function sourceEmptyFix(source: ApiData["sourceStats"][number]): string {
  if (!sourcePrimaryDataFound(source)) return "Install or run the local source once, then refresh.";
  if ((source.sessionsImported ?? 0) === 0) {
    if (source.sourceId === "cursor") return "Open Cursor chat or agent sessions locally, then rescan.";
    if (source.sourceId === "copilot") return "Enable Copilot OTEL export or use Copilot Chat in VS Code, then rescan.";
    if (source.sourceId === "claude") return "Run Claude Code in a repo with local history enabled, then rescan.";
    if (source.sourceId === "antigravity") return "Open an Antigravity agent conversation in a workspace, then rescan.";
    if (source.sourceId === "gemini-cli") return "Run Gemini CLI in a repo so local session files are written, then rescan.";
    if (source.sourceId === "opencode") return "Run OpenCode in a repo so local session storage is written, then rescan.";
    return "Run Codex in a repo so local session files can be imported.";
  }
  if ((source.parseFailureCount ?? 0) > 0) return "Some files were skipped; check Settings for parse warnings.";
  return "Ready.";
}

export function sourceDetectedPaths(source: ApiData["sourceStats"][number], data: ApiData): string[] {
  const statusPaths = data.sources.find((status) => status.id === source.sourceId)?.paths ?? [];
  const paths = [
    source.homePath,
    source.codexHome,
    source.claudeHome,
    source.cursorHome,
    source.copilotHome,
    source.statePath,
    source.sessionsPath,
    source.projectsPath,
    source.historyPath,
    source.otelPath,
    source.globalStoragePath,
    source.workspaceStoragePath,
    ...statusPaths,
  ].filter((value): value is string => Boolean(value));
  return [...new Set(paths)];
}

export function tokenStats(data: ApiData): TokenStats {
  const methodCounts: Record<string, number> = {};
  const confidenceCounts: Record<string, number> = {};
  let tokenSnapshots = 0;
  let sessionsWithTokenData = 0;
  for (const session of data.sessions) {
    const method = session.tokenAggregationMethod ?? "unknown";
    const confidence = session.tokenConfidence ?? "low";
    methodCounts[method] = (methodCounts[method] ?? 0) + 1;
    confidenceCounts[confidence] = (confidenceCounts[confidence] ?? 0) + 1;
    tokenSnapshots += session.tokenSnapshotCount ?? 0;
    if (session.totalTokens > 0) sessionsWithTokenData += 1;
  }
  const topMethod = topEntry(methodCounts)?.[0] ?? "unknown";
  const topConfidence = topEntry(confidenceCounts)?.[0] ?? "low";
  return {
    methodLabel: aggregationMethodLabel(topMethod),
    confidenceLabel: confidenceLabel(topConfidence),
    tokenSnapshots,
    sessionsWithTokenData,
    sessionsMissingTokenData: Math.max(data.scan.rawSessionCount - sessionsWithTokenData - data.sessions.filter(isLocalCommandSession).length, 0),
    methodCounts,
    confidenceCounts,
  };
}

export function usageBreakdownRows(data: ApiData, tab: BreakdownTab): BreakdownRow[] {
  if (tab === "apps") return usageByApp(data);
  return usageBySource(data);
}

export function usageBySource(data: ApiData): BreakdownRow[] {
  const labels = new Map(data.sources.map((source) => [source.id, source.label]));
  const rows = new Map<string, BreakdownRow>();
  for (const source of data.sources) {
    rows.set(source.id, { id: source.id, label: source.label, source: source.id, sessionCount: 0, totalTokens: 0, estimatedCostUsd: undefined, knownCostSessions: 0, unknownCostSessions: 0, missingTokenSessions: 0 });
  }
  for (const session of data.sessions) {
    const row = rows.get(session.sourceClient) ?? {
      id: session.sourceClient,
      label: labels.get(session.sourceClient) ?? sourceLabel(session.sourceClient),
      source: session.sourceClient,
      sessionCount: 0,
      totalTokens: 0,
      estimatedCostUsd: undefined,
      knownCostSessions: 0,
      unknownCostSessions: 0,
      missingTokenSessions: 0,
    };
    row.sessionCount += 1;
    row.totalTokens += session.totalTokens;
    row.missingTokenSessions += session.totalTokens > 0 || isLocalCommandSession(session) ? 0 : 1;
    addCostCoverage(row, session);
    rows.set(session.sourceClient, row);
  }
  return [...rows.values()];
}

export function usageByApp(data: ApiData): BreakdownRow[] {
  return groupSessionsForBreakdown(data.sessions, (session) => session.sourceApp || surfaceLabel(session.detectedSurface), (session) => session.sourceApp || surfaceLabel(session.detectedSurface));
}

export function groupSessionsForBreakdown(sessions: Session[], keyFn: (session: Session) => string, labelFn: (session: Session) => string, iconLabelFn = labelFn): BreakdownRow[] {
  const rows = new Map<string, BreakdownRow>();
  for (const session of sessions) {
    const id = keyFn(session);
    const row = rows.get(id) ?? {
      id,
      label: labelFn(session),
      iconLabel: iconLabelFn(session),
      sessionCount: 0,
      totalTokens: 0,
      estimatedCostUsd: undefined,
      knownCostSessions: 0,
      unknownCostSessions: 0,
      missingTokenSessions: 0,
    };
    row.sessionCount += 1;
    row.totalTokens += session.totalTokens;
    row.missingTokenSessions += session.totalTokens > 0 || isLocalCommandSession(session) ? 0 : 1;
    addCostCoverage(row, session);
    rows.set(id, row);
  }
  return [...rows.values()].sort((a, b) => b.totalTokens - a.totalTokens || a.label.localeCompare(b.label));
}

/** Known subtotal over sessions plus what it leaves out. */
export function sessionCostTotal(sessions: Session[]): CostGap & { estimatedCostUsd: number | undefined; knownCostSessions: number; unknownCostSessions: number } {
  const total = { estimatedCostUsd: undefined, knownCostSessions: 0, unknownCostSessions: 0 };
  for (const session of sessions) addCostCoverage(total, session);
  return total;
}

export function topEntry(record: Record<string, number>): [string, number] | undefined {
  return Object.entries(record).sort((a, b) => b[1] - a[1])[0];
}

export function aggregationMethodLabel(method: string): string {
  if (method === "final_snapshot") return "Final checkpoint";
  if (method === "delta_sum") return "Delta sum";
  if (method === "direct_usage") return "Direct usage";
  if (method === "estimated") return "Estimated";
  return "Unknown";
}

export function confidenceLabel(confidence: string): string {
  if (confidence === "high") return "High";
  if (confidence === "medium") return "Medium";
  return "Low";
}

export function cacheRate(repo: UsageGroup): number {
  return repo.inputTokens > 0 ? repo.cachedInputTokens / repo.inputTokens : 0;
}

export function sortRepoRows(repos: RepoRow[], sort: { key: RepoSortKey; direction: SortDirection }): RepoRow[] {
  return [...repos].sort((a, b) => applyDirection(compareRepo(a, b, sort.key), sort.direction));
}

export function sortModelRows(models: ModelUsageRow[], sort: { key: ModelSortKey; direction: SortDirection }): ModelUsageRow[] {
  return [...models].sort((a, b) => applyDirection(compareModel(a, b, sort.key), sort.direction));
}

export function compareModel(a: ModelUsageRow, b: ModelUsageRow, key: ModelSortKey): number {
  if (key === "model") return a.label.localeCompare(b.label);
  if (key === "cost") return nullableNumber(a.estimatedCostUsd) - nullableNumber(b.estimatedCostUsd);
  if (key === "tokens") return a.totalTokens - b.totalTokens;
  if (key === "input") return a.inputTokens - b.inputTokens;
  if (key === "cached") return a.cachedInputTokens - b.cachedInputTokens;
  if (key === "output") return a.outputTokens - b.outputTokens;
  if (key === "reasoning") return a.reasoningTokens - b.reasoningTokens;
  if (key === "sessions") return a.sessionCount - b.sessionCount;
  if (key === "cache") return a.cacheRate - b.cacheRate;
  if (key === "repo") return (a.topRepo?.label ?? "").localeCompare(b.topRepo?.label ?? "");
  return latestActivityTimestamp(a) - latestActivityTimestamp(b);
}

export function latestActivityTimestamp(row: ModelUsageRow): number {
  const raw = row.latestSession?.startedAt ?? row.latestSession?.endedAt;
  if (!raw) return Number.NEGATIVE_INFINITY;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

export function compareRepo(a: RepoRow, b: RepoRow, key: RepoSortKey): number {
  if (key === "repo") return a.label.localeCompare(b.label);
  if (key === "cost") return nullableNumber(a.estimatedCostUsd) - nullableNumber(b.estimatedCostUsd);
  if (key === "tokens") return a.totalTokens - b.totalTokens;
  if (key === "input") return a.inputTokens - b.inputTokens;
  if (key === "cached") return a.cachedInputTokens - b.cachedInputTokens;
  if (key === "output") return a.outputTokens - b.outputTokens;
  if (key === "reasoning") return a.reasoningTokens - b.reasoningTokens;
  if (key === "sessions") return a.sessionCount - b.sessionCount;
  if (key === "files") return a.fileEditCount - b.fileEditCount;
  if (key === "failed") return a.failedCommandCount - b.failedCommandCount;
  if (key === "roi") return tokenRoiSortValue(a) - tokenRoiSortValue(b);
  if (key === "warnings") return a.warnings.length - b.warnings.length;
  return cacheRate(a) - cacheRate(b);
}

export function tokenRoiSortValue(repo: RepoRow): number {
  if (repo.fileEditCount === 0) return Number.POSITIVE_INFINITY;
  return repo.totalTokens / repo.fileEditCount;
}

export function sortSessionRows(sessions: Session[], sort: { key: SessionSortKey; direction: SortDirection }): Session[] {
  return [...sessions].sort((a, b) => applyDirection(compareSession(a, b, sort.key), sort.direction));
}

export function compareSession(a: Session, b: Session, key: SessionSortKey): number {
  if (key === "repo") return a.repoName.localeCompare(b.repoName);
  if (key === "app") return `${sourceLabel(a.sourceClient)} ${a.sourceApp}`.localeCompare(`${sourceLabel(b.sourceClient)} ${b.sourceApp}`);
  // Sort by what the row shows: the cleaned title and the main model.
  if (key === "session") return sessionFullTitle(a).localeCompare(sessionFullTitle(b));
  if (key === "model") return (sessionModelSummary(a).model ?? "Unknown").localeCompare(sessionModelSummary(b).model ?? "Unknown");
  if (key === "started") return (a.startedAt ?? "").localeCompare(b.startedAt ?? "");
  if (key === "cost") return nullableNumber(a.estimatedCostUsd) - nullableNumber(b.estimatedCostUsd);
  if (key === "tokens") return a.totalTokens - b.totalTokens;
  if (key === "input") return a.inputTokens - b.inputTokens;
  if (key === "cached") return a.cachedInputTokens - b.cachedInputTokens;
  if (key === "output") return a.outputTokens - b.outputTokens;
  if (key === "reasoning") return a.reasoningTokens - b.reasoningTokens;
  if (key === "duration") return (a.durationMs ?? 0) - (b.durationMs ?? 0);
  if (key === "prompts") return (a.userPromptCount ?? 0) - (b.userPromptCount ?? 0);
  if (key === "commands") return (a.shellCommandCount ?? 0) - (b.shellCommandCount ?? 0);
  if (key === "files") return (a.fileEditCount ?? 0) - (b.fileEditCount ?? 0);
  if (key === "failed") return importantCommandFailures(a) - importantCommandFailures(b);
  if (key === "warnings") return a.warnings.length - b.warnings.length;
  return a.messageCount - b.messageCount;
}

const legacyDefaultColumns = ["input", "cached", "output", "reasoning", "messages", "prompts", "commands", "commandIssues", "edits"];

/** Saved column choice: v2 wins; a customised v1 list carries over, the old default every visitor stored does not. */
export function savedSessionColumns(v2: string | null, v1: string | null): SessionColumnKey[] {
  const parse = (raw: string | null) => {
    try {
      const value: unknown = JSON.parse(raw ?? "null");
      return Array.isArray(value) ? value.filter((key): key is string => typeof key === "string") : undefined;
    } catch {
      return undefined;
    }
  };
  const current = parse(v2);
  const legacy = current ? undefined : parse(v1);
  const legacyIsDefault = legacy?.length === legacyDefaultColumns.length && legacyDefaultColumns.every((key) => legacy.includes(key));
  const keys = current ?? (legacy && !legacyIsDefault ? legacy : undefined);
  return keys ? sessionColumnOptions.filter((option) => keys.includes(option.key)).map((option) => option.key) : defaultSessionColumns;
}

export function sessionMatchesSearch(session: Session, search: string): boolean {
  const query = search.trim().toLowerCase();
  if (!query) return true;
  const isUnpricedTokenSession = session.estimatedCostUsd === undefined && session.totalTokens > 0;
  const haystack = [
    sessionFullTitle(session),
    sessionTitleSource(session),
    session.id,
    session.repoName,
    session.sourceApp,
    surfaceLabel(session.detectedSurface),
    session.model,
    ...(session.modelUsage ?? []).map((part) => part.model),
    outcomeLabel(session.sessionOutcome),
    isPartlyPriced(session) ? "unpriced partly priced partial pricing cannot be priced missing pricing missing price" : undefined,
    isUnpricedTokenSession ? "unpriced cannot be priced missing pricing missing price missing token split missing token breakdown api-equivalent cost unavailable" : undefined,
    // Keywords used by Data quality "Open affected sessions" actions.
    session.parseStatus === "failed" || (session.parseErrors?.length ?? 0) > 0 ? "parsed partially parse issue" : undefined,
    session.warnings.includes("repo_unverified_no_git_root") ? "repo unverified" : undefined,
    ...session.warnings.map(readableWarning),
  ].filter(Boolean).join(" ").toLowerCase();
  return haystack.includes(query);
}

export function sessionMatchesQuickFilter(session: Session, filter: QuickSessionFilter | ""): boolean {
  if (!filter) return true;
  if (filter === "long") return (session.durationMs??0)>=3600000;
  if (filter === "mixed") return (session.modelUsage?.length??0)>1;
  if (filter === "expensive") return (session.estimatedCostUsd??0)>=10;
  if (filter === "highToken") return session.totalTokens >= 1_000_000;
  if (filter === "failedCommands") return importantCommandFailures(session) > 0;
  if (filter === "noEdits") return (session.fileEditCount ?? 0) === 0;
  if (filter === "completed") return session.sessionOutcome === "completed";
  if (filter === "partial") return session.sessionOutcome === "partial";
  if (filter === "vscode") return session.detectedSurface === "vscode_extension" || session.sourceApp.toLowerCase().includes("vs code");
  if (filter === "terminal") return session.detectedSurface === "terminal_cli" || session.sourceApp.toLowerCase().includes("terminal");
  return (session.detectedSurface ?? "unknown") === "unknown";
}

export function sessionMatchesRepoQuickFilter(session: Session, filter: RepoSessionQuickFilter | "", sessions: Session[]): boolean {
  if (!filter) return true;
  if (filter === "expensive") return isCostOutlier(session, sessionCostOutlierThreshold(sessions));
  if (filter === "partial") return session.sessionOutcome === "partial" || session.sessionOutcome === "failed";
  if (filter === "longRunning") return isLongRunningSession(session, sessions);
  if (filter === "commandIssues") return importantCommandFailures(session) > 0 || (session.repeatedFailureClusters ?? 0) > 0;
  return (session.model ?? "").toLowerCase().includes("opus");
}

export function sessionCostOutlierThreshold(sessions: Session[]): number | undefined {
  // Known subtotals would pull "typical" down, so only fully priced sessions set it.
  const costs = sessions.filter((session) => !isPartlyPriced(session)).map((session) => session.estimatedCostUsd).filter((value): value is number => value !== undefined).sort((a, b) => a - b);
  // With fewer than three fully priced sessions there is no meaningful "typical" cost to stand out from.
  if (costs.length < 3) return undefined;
  const average = costs.reduce((sum, value) => sum + value, 0) / costs.length;
  return Math.max(average * 2, costs[Math.floor(costs.length * 0.75)] ?? average);
}

export function isCostOutlier(session: Session, threshold: number | undefined): boolean {
  return threshold !== undefined && session.estimatedCostUsd !== undefined && session.estimatedCostUsd >= threshold && session.estimatedCostUsd > 0;
}

export function isLongRunningSession(session: Session, sessions: Session[]): boolean {
  const durations = sessions.map((item) => item.durationMs ?? 0).filter((value) => value > 0);
  if (!session.durationMs || !durations.length) return false;
  const average = durations.reduce((sum, value) => sum + value, 0) / durations.length;
  return session.durationMs >= Math.max(60 * 60_000, average * 1.75);
}

export function insightSeverity(item: InsightItem): "Info" | "Warning" | "Critical" {
  if (item.critical) return "Critical";
  if (item.tone === "attention") return "Warning";
  return "Info";
}

export function applyDirection(value: number, direction: SortDirection): number {
  return direction === "asc" ? value : -value;
}

export function nullableNumber(value: number | undefined): number {
  return value ?? Number.NEGATIVE_INFINITY;
}

export function usePagination<T>(items: T[], pageSize: number): { page: number; pageCount: number; items: T[]; setPage: (page: number) => void } {
  const safePageSize = Math.max(1, pageSize);
  const [page, setPageState] = React.useState(1);
  const pageCount = Math.max(1, Math.ceil(items.length / safePageSize));
  React.useEffect(() => {
    setPageState(1);
  }, [items.length, safePageSize]);
  const setPage = React.useCallback((nextPage: number) => {
    setPageState(Math.min(Math.max(1, nextPage), pageCount));
  }, [pageCount]);
  const safePage = Math.min(page, pageCount);
  return {
    page: safePage,
    pageCount,
    items: items.slice((safePage - 1) * safePageSize, safePage * safePageSize),
    setPage,
  };
}

export function topSessions(sessions: Session[], hasKnownCost: boolean): Session[] {
  return [...sessions].sort((a, b) => (hasKnownCost ? nullableNumber(b.estimatedCostUsd) - nullableNumber(a.estimatedCostUsd) : b.totalTokens - a.totalTokens));
}

export function recentSessions(sessions: Session[]): Session[] {
  return [...sessions].sort((a, b) => (b.startedAt ?? b.endedAt ?? "").localeCompare(a.startedAt ?? a.endedAt ?? ""));
}

export function findSessionById(data: ApiData, sessionId: string | null): Session | undefined {
  if (!sessionId) return undefined;
  return data.sessions.find((session) => session.id === sessionId);
}

export function exportSessionsCsv(sessions: Session[]): void {
  const rows = sessions.map((session) => ({
    repo: session.repoName,
    repoRoot: session.repoRoot,
    source: sourceLabel(session.sourceClient),
    app: session.sourceApp ?? surfaceLabel(session.detectedSurface),
    session: sessionFullTitle(session),
    sessionId: session.id,
    model: session.model ?? "Unknown",
    startedAt: session.startedAt ?? "",
    durationMs: session.durationMs ?? "",
    estimatedCostUsd: session.estimatedCostUsd ?? "",
    unpricedTokens: unpricedTokensOf(session),
    totalTokens: session.totalTokens,
    inputTokens: session.inputTokens,
    cachedInputTokens: session.cachedInputTokens,
    outputTokens: session.outputTokens,
    reasoningTokens: session.reasoningTokens,
    messages: session.messageCount,
    prompts: session.userPromptCount ?? 0,
    commands: session.shellCommandCount ?? 0,
    commandIssues: importantCommandFailures(session),
    fileEdits: session.fileEditCount ?? 0,
    outcome: session.sessionOutcome ?? "unknown",
    tokenConfidence: session.tokenConfidence ?? "unknown",
    worktreeRoot: session.worktreeRoot ?? "",
  }));
  downloadText(`repospend-sessions-${new Date().toISOString().slice(0, 10)}.csv`, objectsToCsv(rows));
}

export function exportReposCsv(repos: RepoRow[]): void {
  const rows = repos.map((repo) => ({
    repo: repo.label,
    repoRoot: repo.id,
    estimatedCostUsd: repo.estimatedCostUsd ?? "",
    unpricedTokens: repo.unpricedTokens ?? 0,
    totalTokens: repo.totalTokens,
    inputTokens: repo.inputTokens,
    cachedInputTokens: repo.cachedInputTokens,
    outputTokens: repo.outputTokens,
    reasoningTokens: repo.reasoningTokens,
    sessions: repo.sessionCount,
    fileEdits: repo.fileEditCount,
    commandIssues: repo.failedCommandCount,
    tokenRoi: repo.tokenRoiLabel,
    warnings: repo.warnings.join("; "),
  }));
  downloadText(`repospend-repos-${new Date().toISOString().slice(0, 10)}.csv`, objectsToCsv(rows));
}

export function objectsToCsv(rows: Array<Record<string, string | number>>): string {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]!);
  return [
    headers.join(","),
    ...rows.map((row) => headers.map((header) => csvCell(row[header] ?? "")).join(",")),
  ].join("\n");
}

export function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function parseTokenAmount(value?: string): number | undefined {
  if (!value) return undefined;
  const match = value.replaceAll(",", "").match(/([\d.]+)\s*([kmb])?/i);
  if (!match?.[1]) return undefined;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return undefined;
  const unit = match[2]?.toLowerCase();
  const multiplier = unit === "b" ? 1_000_000_000 : unit === "m" ? 1_000_000 : unit === "k" ? 1_000 : 1;
  return Math.round(base * multiplier);
}

export function parseDurationAmount(value?: string): number {
  if (!value) return 0;
  const normalized = value.trim().toLowerCase();
  const minutesSeconds = normalized.match(/([\d.]+)m(?:(\d+(?:\.\d+)?)s)?/);
  if (minutesSeconds?.[1]) {
    return Number(minutesSeconds[1]) * 60_000 + Number(minutesSeconds[2] ?? 0) * 1000;
  }
  const match = normalized.match(/([\d.]+)\s*(ms|s|m|h)?/);
  if (!match?.[1]) return 0;
  const base = Number(match[1]);
  const unit = match[2] ?? "ms";
  if (unit === "h") return base * 3_600_000;
  if (unit === "m") return base * 60_000;
  if (unit === "s") return base * 1000;
  return base;
}

export function rtkAvoidedCostRate(pricing: PricingResponse): number {
  return pricing.models["gpt-5.5"]?.inputPerMillion ?? pricing.models["gpt-5"]?.inputPerMillion ?? Object.values(pricing.models)[0]?.inputPerMillion ?? 5;
}

export function estimateAvoidedCostUsd(tokensAvoided: number | undefined, pricing: PricingResponse): number | undefined {
  if (tokensAvoided === undefined) return undefined;
  return Number(((tokensAvoided / 1_000_000) * rtkAvoidedCostRate(pricing)).toFixed(6));
}

export function readableCommandName(command: string): string {
  return command.replace(/\s+/g, " ").trim();
}

export function shortCommand(command: string): string {
  const readable = readableCommandName(command);
  return readable.length > 96 ? `${readable.slice(0, 96)}...` : readable;
}

export function readableIssueLabel(value: string): string {
  return value
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function sortedRtkCommands(commands: RtkCommand[], sort: { key: RtkCommandSortKey; direction: SortDirection }): RtkCommand[] {
  return [...commands].sort((a, b) => {
    let value = 0;
    if (sort.key === "command") value = a.command.localeCompare(b.command);
    if (sort.key === "count") value = (a.count ?? 0) - (b.count ?? 0);
    if (sort.key === "saved") value = (parseTokenAmount(a.saved) ?? 0) - (parseTokenAmount(b.saved) ?? 0);
    if (sort.key === "reduction") value = (a.averageSavedPercent ?? -1) - (b.averageSavedPercent ?? -1);
    if (sort.key === "runtime") value = parseDurationAmount(a.time) - parseDurationAmount(b.time);
    return sort.direction === "asc" ? value : -value;
  });
}

export function listText(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`;
}

export function parseRecentRtkCommand(line: string): { time?: string; command: string; savings?: string } {
  const [time, rest = line] = line.split("•").map((part) => part.trim());
  const savings = rest.match(/(-?\d+(?:\.\d+)?%\s*\([^)]+\))$/)?.[1];
  const command = savings ? rest.slice(0, -savings.length).trim() : rest;
  return {
    ...(time && time !== rest ? { time } : {}),
    command: readableCommandName(command),
    ...(savings ? { savings } : {}),
  };
}

export function rtkRecommendedActions({
  gain,
  topCommand,
  commandsProcessed,
  savingsRate,
  coverageGaps,
}: {
  gain: RtkGain;
  topCommand: RtkCommand | undefined;
  commandsProcessed: number | undefined;
  savingsRate: number | undefined;
  coverageGaps: RtkCoverageGap[];
}): string[] {
  const actions: string[] = [];
  const topGap = [...coverageGaps].sort((a, b) => (parseTokenAmount(b.estimatedSavings) ?? 0) - (parseTokenAmount(a.estimatedSavings) ?? 0))[0];
  if (topGap) {
    actions.push(`${topGap.command} is the biggest discovered coverage gap; use ${topGap.rtkEquivalent ?? "the matching RTK wrapper"} when possible.`);
  } else if (gain.rtkDiscoverAvailable === false) {
    actions.push("Coverage discovery could not run locally, so RepoSpend can only show RTK gain data for now.");
  }
  if (gain.rtkCodexHookStatus === "unknown" || gain.rtkCodexHookStatus === undefined) {
    actions.push("Codex hook status is unknown; check RTK hook setup if Codex commands are not being compressed.");
  }
  if (topCommand?.count && topCommand.count >= 25) {
    actions.push(`${readableCommandName(topCommand.command)} appears often; review whether agents are repeating that command more than needed.`);
  }
  if (commandsProcessed && savingsRate !== undefined && savingsRate >= 50) {
    actions.push("RTK savings are high, so your local command proxy setup appears to be working well.");
  }
  return actions;
}

export function sessionPositiveSignals(session: Session): string[] {
  const items: string[] = [];
  if ((session.fileEditCount ?? 0) > 0) items.push(`${count(session.fileEditCount ?? 0, "file edit")} detected.`);
  if (session.sourceClient === "codex" && importantCommandFailures(session) === 0) items.push("No possible failed commands in classified shell exits.");
  if (session.parseStatus === "ok") items.push("Local session log parsed cleanly.");
  // Parser problems undermine token counts, so never pair them with a high-confidence claim.
  if (session.tokenConfidence === "high" && (!session.parseStatus || session.parseStatus === "ok")) items.push("Token counting confidence is high.");
  if (session.inputTokens > 0 && session.cachedInputTokens / session.inputTokens >= 0.5) items.push("Cached input reuse was strong.");
  if (session.repoRoot && !session.repoRoot.includes("unverified")) items.push("Session resolved to a repo or folder.");
  return items;
}

export function sessionConcernSignals(session: Session): string[] {
  const items: string[] = [];
  const commandIssues = importantCommandFailures(session);
  if (commandIssues > 0) items.push(`${count(commandIssues, "possible failed command")} to review.`);
  if (session.sessionOutcome === "partial" || session.sessionOutcome === "failed") items.push(`Outcome is ${outcomeLabel(session.sessionOutcome).toLowerCase()}; check whether the work completed.`);
  if ((session.fileEditCount ?? 0) === 0 && session.totalTokens > 1_000_000) items.push("High-token session with no detected file edits.");
  if (session.estimatedCostUsd === undefined && session.totalTokens > 0) items.push("API-equivalent cost unavailable because pricing or token split is missing.");
  if (isPartlyPriced(session)) items.push(`API-equivalent cost is a known subtotal: ${tokens(unpricedTokensOf(session))} can't be priced and are left out.`);
  if (session.parseStatus && session.parseStatus !== "ok") items.push("Parser reported issues; token, cost and activity counts may be incomplete. Details are in Metadata.");
  if (session.detectedSurface === "unknown") items.push("Surface could not be detected from local logs.");
  if (session.repoName.toLowerCase().includes("unknown") || session.warnings.includes("repo_unverified_no_git_root")) items.push("Repo/folder grouping is unverified because no Git root was detected.");
  if ((session.tokenSnapshotCount ?? 0) === 0 && session.totalTokens === 0 && !isLocalCommandSession(session)) items.push("No token checkpoints were available.");
  return items;
}
