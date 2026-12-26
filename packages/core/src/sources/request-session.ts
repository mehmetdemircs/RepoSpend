import type { NormalizedUsage, PricingRequest, RepoSpendConfig, SourceClient } from "@repospend/types";
import type { PricingTable } from "../pricing.js";
import { resolveRepoInfo } from "../repo.js";
import { priceRequests, pricingNotes } from "./pricing-requests.js";

/** Shared input for adapters whose local data is a list of individually attributable model requests. */
export interface RequestSessionInput {
  id: string;
  sourceClient: SourceClient;
  sourceApp: string;
  sourcePath: string;
  cwd: string | undefined;
  title: string | undefined;
  /** Provider reported by the client; inferred from the model name when absent. */
  provider?: string | undefined;
  requests: PricingRequest[];
  /** Used only when no request carries a timestamp. */
  fallbackStartedAt?: string | undefined;
  fallbackEndedAt?: string | undefined;
  userPromptCount?: number;
  assistantMessageCount?: number;
  rawEventCount: number;
  parseErrors: string[];
  warnings: string[];
  surfaceReason: string;
  sourceMetadata?: Record<string, unknown> | undefined;
}

export function buildRequestSession(input: RequestSessionInput, options: { config?: RepoSpendConfig | undefined; pricing: PricingTable }): NormalizedUsage {
  const repo = input.cwd
    ? resolveRepoInfo(input.cwd, options.config)
    : { repoRoot: `unknown-${input.sourceClient}-repo`, worktreeRoot: undefined, repoName: "Unknown repo/folder", gitRemoteUrl: undefined, gitBranch: undefined, warnings: ["repo_unverified_no_git_root", `${input.sourceClient}_missing_cwd`] };
  const sum = (pick: (request: PricingRequest) => number | undefined) => input.requests.reduce((total, request) => total + (pick(request) ?? 0), 0);
  const inputTokens = sum((request) => request.inputTokens);
  const outputTokens = sum((request) => request.outputTokens);
  const reasoningTokens = sum((request) => request.reasoningTokens);
  const totalTokens = inputTokens + outputTokens + reasoningTokens;
  const hasTokens = input.requests.length > 0 && totalTokens > 0;
  const timestamps = input.requests.map((request) => request.timestamp).filter((value): value is string => Boolean(value)).sort();
  const startedAt = timestamps[0] ?? input.fallbackStartedAt;
  const endedAt = timestamps.at(-1) ?? input.fallbackEndedAt ?? startedAt;
  const model = dominantModel(input.requests);
  const estimate = hasTokens ? priceRequests(input.requests, options.pricing) : undefined;
  const warnings = [...new Set([
    ...repo.warnings,
    ...input.warnings,
    ...(hasTokens ? [] : ["missing_token_breakdown"]),
    ...(estimate ? pricingNotes(estimate) : []),
    // Undated requests keep no invented time; historical repricing treats them as undated.
    ...(input.requests.some((request) => !request.timestamp) ? ["request_timestamp_missing"] : []),
  ])];
  const assistantMessageCount = input.assistantMessageCount ?? input.requests.length;
  const userPromptCount = input.userPromptCount ?? 0;
  return {
    id: input.id,
    sourceClient: input.sourceClient,
    sourceApp: input.sourceApp,
    sourceAppRaw: input.sourceClient,
    sourcePath: input.sourcePath,
    repoRoot: repo.repoRoot,
    worktreeRoot: repo.worktreeRoot,
    repoName: repo.repoName,
    cwd: input.cwd ?? "",
    gitRemoteUrl: repo.gitRemoteUrl,
    gitBranch: repo.gitBranch,
    title: input.title,
    startedAt,
    endedAt,
    model,
    provider: input.provider ?? providerForModel(model),
    inputTokens,
    cachedInputTokens: sum((request) => request.cachedInputTokens),
    cacheCreationInputTokens: sum((request) => request.cacheCreationInputTokens),
    outputTokens,
    reasoningTokens,
    reasoningOutputTokens: reasoningTokens,
    totalTokens,
    modelUsage: estimate?.modelUsage,
    pricingRequests: hasTokens ? input.requests : undefined,
    tokenAggregationMethod: hasTokens ? "direct_usage" : "unknown",
    tokenConfidence: hasTokens ? "high" : "low",
    tokenSnapshotCount: input.requests.length,
    estimatedCostUsd: estimate?.costUsd,
    unpricedTokens: estimate?.unpricedTokens,
    messageCount: userPromptCount + assistantMessageCount,
    rawTokenTotal: hasTokens ? totalTokens : undefined,
    warnings,
    durationMs: startedAt && endedAt ? Math.max(Date.parse(endedAt) - Date.parse(startedAt), 0) : undefined,
    rawEventCount: input.rawEventCount,
    parseStatus: input.parseErrors.length ? "partial" : "ok",
    parseErrors: input.parseErrors,
    detectedSurface: "terminal_cli",
    surfaceConfidence: "medium",
    surfaceReason: input.surfaceReason,
    sourceMetadata: input.sourceMetadata,
    userPromptCount,
    assistantMessageCount,
    toolCallCount: 0,
    shellCommandCount: 0,
    failedToolCallCount: 0,
    nonZeroCommandEvents: 0,
    importantCommandFailures: 0,
    harmlessNonZeroEvents: 0,
    exploratoryMisses: 0,
    repeatedFailureClusters: 0,
    commandIssueSeverity: "none",
    commandIssueImpact: "none",
    topFailureType: undefined,
    commandIssueSamples: [],
    fileReadCount: 0,
    fileEditCount: 0,
  };
}

/** Model with the most tokens; ties keep the first seen. */
function dominantModel(requests: PricingRequest[]): string | undefined {
  const totals = new Map<string, number>();
  for (const request of requests) {
    if (!request.model) continue;
    totals.set(request.model, (totals.get(request.model) ?? 0) + request.inputTokens + request.outputTokens + request.reasoningTokens);
  }
  let best: string | undefined;
  for (const [model, total] of totals) if (best === undefined || total > totals.get(best)!) best = model;
  return best;
}

export function providerForModel(model: string | undefined): string | undefined {
  if (!model) return undefined;
  const lower = model.toLowerCase();
  if (lower.startsWith("gemini") || lower.startsWith("gemma")) return "google";
  if (lower.startsWith("claude")) return "anthropic";
  if (lower.startsWith("gpt") || /^o\d/.test(lower)) return "openai";
  return undefined;
}

export function isoFromMs(value: unknown): string | undefined {
  const ms = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  return ms > 0 ? isoFromEpochMs(ms) : undefined;
}

/** Undefined for times outside the range Date supports, where toISOString would throw and lose the whole scan. */
export function isoFromEpochMs(ms: number): string | undefined {
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export function isoFromString(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

export function nonNegative(value: unknown): number {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0;
}

/** Safe to store and show. A JSON parser quotes the text it failed on, which can be part of a prompt. */
export function errorMessage(error: unknown): string {
  if (error instanceof SyntaxError) return "invalid_json";
  return error instanceof Error ? error.message : String(error);
}
