import type { TokenAggregation, TokenAggregationMethod, TokenConfidence } from "@repospend/types";

interface CodexTokenAccumulator {
  inputTokens: number;
  cachedInputTokens: number;
  cacheCreationInputTokens: number;
  cacheCreationInputTokens30m: number;
  cacheCreationInputTokens12h: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  tokenAggregationMethod: TokenAggregationMethod;
  tokenConfidence: TokenConfidence;
  tokenSnapshotCount: number;
  warnings: string[];
  cumulativeTokenSnapshots: ExtractedTokenUsage[];
  directTokenUsages: ExtractedTokenUsage[];
  requestUsages: CodexRequestUsage[];
}

interface ExtractedTokenUsage {
  inputTokens: number;
  cachedInputTokens: number;
  cacheCreationInputTokens: number;
  cacheCreationInputTokens30m: number;
  cacheCreationInputTokens12h: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  cumulative: boolean;
  requestDelta?: true;
  responseRecord?: true;
  responseId?: string;
  threadSnapshot?: TokenBuckets;
  model?: string | undefined;
  provider?: string | undefined;
  timestamp?: string | undefined;
  cumulativeSnapshot?: Omit<ExtractedTokenUsage, "cumulative" | "cumulativeSnapshot" | "model" | "provider"> | undefined;
}

export interface CodexRequestUsage {
  signals?: import("@repospend/types").ToolSignals;
  /** Model active for this request when the log records one; falls back to the session model at pricing time. */
  model: string | undefined;
  /** Provider active for this request when the log records one; falls back to the session provider at pricing time. */
  provider?: string | undefined;
  /** Exact request input size when this entry is a single API request; undefined when it is an aggregate snapshot. */
  requestInputTokens: number | undefined;
  inputTokens: number;
  cachedInputTokens: number;
  cacheCreationInputTokens: number;
  cacheCreationInputTokens30m: number;
  cacheCreationInputTokens12h: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  /** Log timestamp of the record that carried this usage, when present. */
  timestamp?: string | undefined;
}

export type CodexTokenRecord = unknown;

export type CodexTokenAggregation = Pick<
  TokenAggregation,
  | "inputTokens"
  | "cachedInputTokens"
  | "cacheCreationInputTokens"
  | "cacheCreationInputTokens30m"
  | "cacheCreationInputTokens12h"
  | "outputTokens"
  | "reasoningTokens"
  | "totalTokens"
  | "tokenAggregationMethod"
  | "tokenConfidence"
  | "tokenSnapshotCount"
  | "warnings"
> & {
  /** Per-request (or final-snapshot aggregate) usage slices used for request-aware pricing and model rollups. */
  requestUsages: CodexRequestUsage[];
};

export function aggregateTokens(records: CodexTokenRecord[], modelForRecord?: (record: CodexTokenRecord) => string | undefined): CodexTokenAggregation {
  const collector = tokenCollector();
  for (const record of records) collector.add(record, modelForRecord?.(record));
  return collector.finish();
}

/** Incremental form: keeps only compact usage snapshots, so a transcript never has to fit in memory. */
export function tokenCollector(): { add: (record: CodexTokenRecord, model: string | undefined, provider?: string | undefined) => boolean; finish: () => CodexTokenAggregation } {
  const accumulator = emptyTokenAccumulator();
  return {
    add: (record, model, provider) => collectRecordTokens(accumulator, record, model, provider),
    finish: () => {
      finalizeTokenAccumulator(accumulator);
      return tokenAggregation(accumulator);
    },
  };
}

function tokenAggregation(accumulator: CodexTokenAccumulator): CodexTokenAggregation {
  return {
    inputTokens: accumulator.inputTokens,
    cachedInputTokens: accumulator.cachedInputTokens,
    cacheCreationInputTokens: accumulator.cacheCreationInputTokens || undefined,
    cacheCreationInputTokens30m: accumulator.cacheCreationInputTokens30m || undefined,
    cacheCreationInputTokens12h: accumulator.cacheCreationInputTokens12h || undefined,
    outputTokens: accumulator.outputTokens,
    reasoningTokens: accumulator.reasoningTokens,
    totalTokens: accumulator.totalTokens,
    tokenAggregationMethod: accumulator.tokenAggregationMethod,
    tokenConfidence: accumulator.tokenConfidence,
    tokenSnapshotCount: accumulator.tokenSnapshotCount,
    warnings: accumulator.warnings,
    requestUsages: accumulator.requestUsages,
  };
}

function emptyTokenAccumulator(): CodexTokenAccumulator {
  return {
    inputTokens: 0,
    cachedInputTokens: 0,
    cacheCreationInputTokens: 0,
    cacheCreationInputTokens30m: 0,
    cacheCreationInputTokens12h: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    tokenAggregationMethod: "unknown",
    tokenConfidence: "low",
    tokenSnapshotCount: 0,
    warnings: [],
    cumulativeTokenSnapshots: [],
    directTokenUsages: [],
    requestUsages: [],
  };
}

function collectRecordTokens(accumulator: CodexTokenAccumulator, record: unknown, model: string | undefined, provider: string | undefined): boolean {
  const usage = extractRecordTokens(record);
  if (!usage) return false;
  usage.model = model;
  usage.provider = provider;
  const timestamp = record && typeof record === "object" ? (record as { timestamp?: unknown }).timestamp : undefined;
  if (typeof timestamp === "string" && Number.isFinite(Date.parse(timestamp))) usage.timestamp = new Date(timestamp).toISOString();
  accumulator.tokenSnapshotCount += 1;
  if (usage.cumulative) {
    accumulator.cumulativeTokenSnapshots.push(usage);
  } else {
    accumulator.directTokenUsages.push(usage);
  }
  return true;
}

function finalizeTokenAccumulator(accumulator: CodexTokenAccumulator): void {
  const invalidSnapshots = [...accumulator.cumulativeTokenSnapshots, ...accumulator.directTokenUsages].filter((usage) => !isValidTokenUsage(usage)).length;
  if (invalidSnapshots > 0) accumulator.warnings.push(`invalid_token_snapshots:${invalidSnapshots}`);
  const cumulative = accumulator.cumulativeTokenSnapshots.filter((snapshot) => isValidTokenUsage(snapshot));
  const direct = accumulator.directTokenUsages.filter((usage) => isValidTokenUsage(usage));
  const requestDeltas = direct.filter((usage) => usage.requestDelta);
  if (cumulative.length > 0 && requestDeltas.length === 0) {
    const finalSnapshot = cumulative.reduce((best, snapshot) => (snapshot.totalTokens >= best.totalTokens ? snapshot : best), cumulative[0]!);
    applyFinalUsage(accumulator, finalSnapshot);
    accumulator.tokenAggregationMethod = "final_snapshot";
    accumulator.tokenConfidence = "high";
    // A cumulative snapshot is a whole-session aggregate: price it as one request with
    // unknown request size so long-context tiers flag an assumption instead of guessing.
    // An undivided one leaves its model unset so the adapter falls back to the session model rather than
    // crediting the whole session to whichever request happened to log the last snapshot.
    accumulator.requestUsages = snapshotShares(cumulative, finalSnapshot).map((share) => requestUsageFrom(share, undefined));
    if (accumulator.directTokenUsages.length > 0) accumulator.warnings.push("token_direct_usage_ignored_after_cumulative_snapshot");
    return;
  }

  if (direct.length > 0) {
    // Prefer explicit per-request deltas over cumulative or unclassified records that may overlap.
    const candidates = cumulative.length > 0 ? requestDeltas : direct;
    const filteredDirect = filterDuplicateDirectUsages(candidates);
    const pricedCheckpoints = new Set(filteredDirect.flatMap((delta) => {
      const snapshot = delta.cumulativeSnapshot ?? delta.threadSnapshot;
      return snapshot ? [tokenUsageKey(snapshot)] : [];
    }));
    const hasUnmatchedCheckpoint = cumulative.some((snapshot) => !pricedCheckpoints.has(tokenUsageKey(snapshot)));
    if (hasUnmatchedCheckpoint) accumulator.warnings.push("codex_cumulative_checkpoint_without_request_detail");
    const total = filteredDirect.reduce(
      (sum, usage) => ({
        inputTokens: sum.inputTokens + usage.inputTokens,
        cachedInputTokens: sum.cachedInputTokens + usage.cachedInputTokens,
        cacheCreationInputTokens: sum.cacheCreationInputTokens + usage.cacheCreationInputTokens,
        cacheCreationInputTokens30m: sum.cacheCreationInputTokens30m + usage.cacheCreationInputTokens30m,
        cacheCreationInputTokens12h: sum.cacheCreationInputTokens12h + usage.cacheCreationInputTokens12h,
        outputTokens: sum.outputTokens + usage.outputTokens,
        reasoningTokens: sum.reasoningTokens + usage.reasoningTokens,
        totalTokens: sum.totalTokens + usage.totalTokens,
      }),
      { inputTokens: 0, cachedInputTokens: 0, cacheCreationInputTokens: 0, cacheCreationInputTokens30m: 0, cacheCreationInputTokens12h: 0, outputTokens: 0, reasoningTokens: 0, totalTokens: 0 },
    );
    applyFinalUsage(accumulator, total);
    accumulator.tokenAggregationMethod = "delta_sum";
    accumulator.tokenConfidence = hasUnmatchedCheckpoint ? "medium" : "high";
    accumulator.requestUsages = filteredDirect.map((usage) => requestUsageFrom(usage, usage.inputTokens));
    const skipped = candidates.length - filteredDirect.length;
    if (skipped > 0) accumulator.warnings.push("duplicate_or_stale_token_snapshots_skipped");
    return;
  }

  accumulator.tokenAggregationMethod = "unknown";
  accumulator.tokenConfidence = "low";
}

const bucketKeys = ["inputTokens", "cachedInputTokens", "cacheCreationInputTokens", "cacheCreationInputTokens30m", "cacheCreationInputTokens12h", "outputTokens", "reasoningTokens", "totalTokens"] as const;

/**
 * The final snapshot, divided only where the provider or model changed, so one rate never covers another's tokens.
 * Each share is the recorded growth of the running total while that pair was active, and they add up to the total.
 */
function snapshotShares(snapshots: ExtractedTokenUsage[], final: ExtractedTokenUsage): ExtractedTokenUsage[] {
  const steps: ExtractedTokenUsage[] = [];
  for (const snapshot of snapshots.slice(0, snapshots.indexOf(final) + 1)) {
    // A total above a later one was restated, so growth is measured from the last one that still holds.
    while (steps.length && bucketKeys.some((key) => steps.at(-1)![key] > snapshot[key])) steps.pop();
    const last = steps.at(-1);
    // Totals logged before anything was declared belong to what is declared first.
    if (last && (last.provider ?? snapshot.provider) === snapshot.provider && (last.model ?? snapshot.model) === snapshot.model) steps.pop();
    steps.push(snapshot);
  }
  if (steps.length === 1) return [{ ...steps[0]!, model: undefined }];
  return steps.map((step, index) => {
    const share = { ...step };
    if (index) for (const key of bucketKeys) share[key] -= steps[index - 1]![key];
    return share;
  }).filter((share) => bucketKeys.some((key) => share[key] > 0));
}

function requestUsageFrom(usage: ExtractedTokenUsage | Omit<ExtractedTokenUsage, "cumulative" | "cumulativeSnapshot">, requestInputTokens: number | undefined): CodexRequestUsage {
  return {
    model: "model" in usage ? usage.model : undefined,
    ...("provider" in usage && usage.provider ? { provider: usage.provider } : {}),
    ...("timestamp" in usage && usage.timestamp ? { timestamp: usage.timestamp } : {}),
    requestInputTokens,
    inputTokens: usage.inputTokens,
    cachedInputTokens: usage.cachedInputTokens,
    cacheCreationInputTokens: usage.cacheCreationInputTokens,
    cacheCreationInputTokens30m: usage.cacheCreationInputTokens30m,
    cacheCreationInputTokens12h: usage.cacheCreationInputTokens12h,
    outputTokens: usage.outputTokens,
    reasoningTokens: usage.reasoningTokens,
    totalTokens: usage.totalTokens,
  };
}

function extractRecordTokens(record: unknown): ExtractedTokenUsage | undefined {
  if (!record || typeof record !== "object") return undefined;
  const object = record as Record<string, unknown>;
  const payload = firstObject(object.payload);
  const payloadInfo = firstObject(payload?.info);

  // Prefer per-turn `last_token_usage`. Codex resets `total_token_usage` on
  // context compaction, so max-of-cumulative under-counts tokens billed before
  // each reset; summing per-turn deltas captures every billed API call.
  const codexLastUsage = firstObject(payloadInfo?.last_token_usage);
  if (codexLastUsage) {
    const usage = tokenUsageFromObject(codexLastUsage, false);
    const cumulativeSnapshot = firstObject(payloadInfo?.total_token_usage);
    const cumulativeUsage = cumulativeSnapshot ? tokenUsageFromObject(cumulativeSnapshot, true) : undefined;
    return usage ? { ...usage, requestDelta: true, cumulativeSnapshot: cumulativeUsage ? stripSnapshot(cumulativeUsage) : undefined } : undefined;
  }

  const codexTotalUsage = firstObject(payloadInfo?.total_token_usage);
  if (codexTotalUsage) {
    return tokenUsageFromObject(codexTotalUsage, true);
  }

  if (object.type === "token_usage_record") {
    const requestUsage = firstObject(payload?.usage);
    const usage = requestUsage && tokenUsageFromObject(requestUsage, false);
    if (!usage) return undefined;
    const responseId = typeof payload?.response_id === "string" ? payload.response_id : "";
    const threadUsage = firstObject(payload?.thread_token_usage);
    const thread = threadUsage && tokenUsageFromObject(threadUsage, true);
    return {
      ...usage,
      requestDelta: true,
      responseRecord: true,
      ...(responseId ? { responseId } : {}),
      ...(thread ? { threadSnapshot: stripSnapshot(thread) } : {}),
    };
  }

  const response = firstObject(object.response);
  const usage = firstObject(object.usage, object.token_usage, object.tokens, response?.usage, payload?.usage, payload?.token_usage, payload?.tokens);
  return tokenUsageFromObject(usage ?? object, false);
}

// Codex can log the same request as a `token_usage_record` and a legacy `token_count`
// a second or two apart with identical request buckets but offset thread totals.
const nearbyResponseMatchMs = 10_000;
// In long tasks the legacy event can trail its response by tens of seconds; beyond the nearby
// window we only pair a strictly adjacent response whose thread-total offset another adjacent pair confirms.
const delayedAdjacentMatchMs = 120_000;

function filterDuplicateDirectUsages(usages: ExtractedTokenUsage[]): ExtractedTokenUsage[] {
  const responses = new Set<ExtractedTokenUsage>();
  const responseKeys = new Set<string>();
  for (const usage of usages) {
    if (!usage.responseRecord) continue;
    // Rebroadcast response records repeat their ID or, without one, the same request and thread totals.
    const key = usage.responseId ? `id:${usage.responseId}` : usage.threadSnapshot ? `usage:${responseUsageKey(usage, usage.threadSnapshot)}` : undefined;
    if (key && responseKeys.has(key)) continue;
    if (key) responseKeys.add(key);
    responses.add(usage);
  }

  // Each response absorbs at most one legacy delta: exact request+thread matches first, regardless of rollout order.
  const unmatched = new Set(responses);
  const byExactKey = groupBy([...responses].filter((usage) => usage.threadSnapshot), (usage) => responseUsageKey(usage, usage.threadSnapshot!));
  const exactMatched = new Set<ExtractedTokenUsage>();
  for (const usage of usages) {
    if (usage.responseRecord || !usage.cumulativeSnapshot) continue;
    const match = byExactKey.get(responseUsageKey(usage, usage.cumulativeSnapshot))?.find((response) => unmatched.has(response));
    if (!match) continue;
    unmatched.delete(match);
    exactMatched.add(usage);
  }
  const byUsageKey = groupBy([...responses].filter((usage) => usage.timestamp), tokenUsageKey);
  const adjacentPairs = adjacentResponsePairs(usages, responses);
  const offsetCounts = new Map<number, number>();
  for (const { offset } of adjacentPairs.values()) offsetCounts.set(offset, (offsetCounts.get(offset) ?? 0) + 1);
  // Independent requests can have identical buckets. Use the surrounding
  // response/delta pairs as local anchors, never a session-wide offset:
  // either counter may reset or move independently during compaction.
  const followingOffsets = new Map<ExtractedTokenUsage, number>();
  let followingOffset: number | undefined;
  for (let i = usages.length - 1; i >= 0; i--) {
    const usage = usages[i]!;
    if (followingOffset !== undefined) followingOffsets.set(usage, followingOffset);
    followingOffset = adjacentPairs.get(usage)?.offset ?? followingOffset;
  }

  const filtered: ExtractedTokenUsage[] = [];
  let previous: TokenBuckets | undefined;
  let priorOffset: number | undefined;
  for (const usage of usages) {
    if (usage.responseRecord) {
      if (responses.has(usage)) filtered.push(usage);
      continue;
    }
    const snapshot = usage.cumulativeSnapshot;
    if (exactMatched.has(usage)) {
      priorOffset = 0;
      previous = snapshot;
      continue;
    }
    if (snapshot && previous) {
      if (sameTokenUsage(snapshot, previous)) continue;
      if (!isMonotonicFrom(snapshot, previous) && looksLikeStaleRegression(snapshot, previous, usage)) continue;
    }
    const adjacent = adjacentPairs.get(usage);
    const reset = snapshot && previous && snapshot.totalTokens < previous.totalTokens;
    if (reset) priorOffset = undefined;
    const nextOffset = followingOffsets.get(usage);
    const confirmedAdjacent = adjacent && unmatched.has(adjacent.response) && (offsetCounts.get(adjacent.offset) ?? 0) >= 2
      && compatibleOffset(adjacent.offset, priorOffset, nextOffset) ? adjacent.response : undefined;
    const match = confirmedAdjacent ?? nearestUnmatchedResponse(usage, byUsageKey.get(tokenUsageKey(usage)), unmatched, priorOffset, nextOffset);
    if (match) {
      unmatched.delete(match);
      if (snapshot && match.threadSnapshot) priorOffset = match.threadSnapshot.totalTokens - snapshot.totalTokens;
    } else {
      filtered.push(usage);
      // A legacy-only delta advanced just the legacy counter.
      if (priorOffset !== undefined && previous && snapshot) priorOffset -= snapshot.totalTokens - previous.totalTokens;
    }
    if (snapshot) previous = snapshot;
  }
  return filtered;
}

// Legacy deltas logged right after a response with identical request buckets, keyed by thread-total offset.
function adjacentResponsePairs(usages: ExtractedTokenUsage[], responses: Set<ExtractedTokenUsage>): Map<ExtractedTokenUsage, { response: ExtractedTokenUsage; offset: number }> {
  const pairs = new Map<ExtractedTokenUsage, { response: ExtractedTokenUsage; offset: number }>();
  for (let index = 1; index < usages.length; index += 1) {
    const legacy = usages[index]!;
    const response = usages[index - 1]!;
    if (legacy.responseRecord || !responses.has(response) || !legacy.cumulativeSnapshot || !response.threadSnapshot) continue;
    if (!legacy.timestamp || !response.timestamp || tokenUsageKey(legacy) !== tokenUsageKey(response)) continue;
    const delay = Date.parse(legacy.timestamp) - Date.parse(response.timestamp);
    if (delay < 0 || delay > delayedAdjacentMatchMs) continue;
    pairs.set(legacy, { response, offset: response.threadSnapshot.totalTokens - legacy.cumulativeSnapshot.totalTokens });
  }
  return pairs;
}

function compatibleOffset(offset: number, prior?: number, next?: number): boolean {
  return prior === undefined || next === undefined || offset === prior || offset === next;
}

function nearestUnmatchedResponse(usage: ExtractedTokenUsage, candidates: ExtractedTokenUsage[] | undefined, unmatched: Set<ExtractedTokenUsage>, priorOffset?: number, nextOffset?: number): ExtractedTokenUsage | undefined {
  if (!usage.timestamp || !candidates) return undefined;
  const at = Date.parse(usage.timestamp);
  let best: ExtractedTokenUsage | undefined;
  let bestGap = Infinity;
  for (const candidate of candidates) {
    if (usage.cumulativeSnapshot && candidate.threadSnapshot) {
      const offset = candidate.threadSnapshot.totalTokens - usage.cumulativeSnapshot.totalTokens;
      if (!compatibleOffset(offset, priorOffset, nextOffset)) continue;
    }
    const gap = Math.abs(Date.parse(candidate.timestamp!) - at);
    if (gap <= nearbyResponseMatchMs && gap < bestGap && unmatched.has(candidate)) {
      best = candidate;
      bestGap = gap;
    }
  }
  return best;
}

function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

type TokenBuckets = Pick<ExtractedTokenUsage, "inputTokens" | "cachedInputTokens" | "cacheCreationInputTokens"
  | "cacheCreationInputTokens30m" | "cacheCreationInputTokens12h" | "outputTokens" | "reasoningTokens" | "totalTokens">;

function responseUsageKey(usage: TokenBuckets, snapshot: TokenBuckets): string {
  return `${tokenUsageKey(snapshot)}/${tokenUsageKey(usage)}`;
}

function tokenUsageKey(usage: TokenBuckets): string {
  return [usage.inputTokens, usage.cachedInputTokens, usage.cacheCreationInputTokens, usage.cacheCreationInputTokens30m,
    usage.cacheCreationInputTokens12h, usage.outputTokens, usage.reasoningTokens, usage.totalTokens].join(":");
}

function sameTokenUsage(a: TokenBuckets, b: TokenBuckets): boolean {
  return a.inputTokens === b.inputTokens && a.cachedInputTokens === b.cachedInputTokens && a.cacheCreationInputTokens === b.cacheCreationInputTokens && a.cacheCreationInputTokens30m === b.cacheCreationInputTokens30m && a.cacheCreationInputTokens12h === b.cacheCreationInputTokens12h && a.outputTokens === b.outputTokens && a.reasoningTokens === b.reasoningTokens && a.totalTokens === b.totalTokens;
}

function isMonotonicFrom(current: TokenBuckets, previous: TokenBuckets): boolean {
  return current.inputTokens >= previous.inputTokens && current.cachedInputTokens >= previous.cachedInputTokens && current.cacheCreationInputTokens >= previous.cacheCreationInputTokens && current.outputTokens >= previous.outputTokens && current.reasoningTokens >= previous.reasoningTokens;
}

function looksLikeStaleRegression(
  current: TokenBuckets,
  previous: TokenBuckets,
  last: TokenBuckets,
): boolean {
  const previousTotal = tokenBucketTotal(previous);
  const currentTotal = tokenBucketTotal(current);
  const lastTotal = tokenBucketTotal(last);
  if (previousTotal <= 0 || currentTotal <= 0 || lastTotal <= 0) return false;
  // A near-previous cumulative total is usually a rebroadcast; the 75% clause catches stale snapshots whose tiny last-token delta would otherwise double-count a mostly repeated turn.
  return currentTotal * 100 >= previousTotal * 98 || (currentTotal * 4 >= previousTotal * 3 && currentTotal + lastTotal * 2 >= previousTotal);
}

function tokenBucketTotal(usage: TokenBuckets): number {
  return usage.inputTokens + usage.cachedInputTokens + usage.outputTokens + usage.reasoningTokens;
}

function stripSnapshot(usage: ExtractedTokenUsage): TokenBuckets {
  return {
    inputTokens: usage.inputTokens,
    cachedInputTokens: usage.cachedInputTokens,
    cacheCreationInputTokens: usage.cacheCreationInputTokens,
    cacheCreationInputTokens30m: usage.cacheCreationInputTokens30m,
    cacheCreationInputTokens12h: usage.cacheCreationInputTokens12h,
    outputTokens: usage.outputTokens,
    reasoningTokens: usage.reasoningTokens,
    totalTokens: usage.totalTokens,
  };
}

function tokenUsageFromObject(target: Record<string, unknown>, cumulative: boolean): ExtractedTokenUsage | undefined {
  const inputDetails = firstObject(target.input_tokens_details, target.inputTokensDetails, target.prompt_tokens_details, target.promptTokensDetails);
  const ttlDetails = firstObject(target.cache_write_tokens_details, target.cacheWriteTokensDetails, inputDetails?.cache_write_tokens_details, inputDetails?.cacheWriteTokensDetails);
  const input = numberFromKeys(target, ["input_tokens", "inputTokens", "prompt_tokens", "promptTokens"]);
  const cached = numberFromKeys(target, ["cached_input_tokens", "cachedInputTokens", "cached_tokens", "cachedTokens", "cache_read_input_tokens"]) || (inputDetails ? numberFromKeys(inputDetails, ["cached_tokens", "cachedTokens"]) : 0);
  const outputWithReasoning = numberFromKeys(target, ["output_tokens", "outputTokens", "completion_tokens", "completionTokens"]);
  const reasoning = numberFromKeys(target, ["reasoning_tokens", "reasoningTokens", "reasoning_output_tokens", "reasoningOutputTokens"]) || (firstObject(target.output_tokens_details, target.outputTokensDetails) ? numberFromKeys(firstObject(target.output_tokens_details, target.outputTokensDetails)!, ["reasoning_tokens", "reasoningTokens"]) : 0);
  const output = Math.max(outputWithReasoning - reasoning, 0);
  const total = numberFromKeys(target, ["total_tokens", "totalTokens", "tokens_used", "tokensUsed"]);
  const cacheWrite30m = ttlDetails ? numberFromKeys(ttlDetails, ["ttl_30m_tokens", "ttl30mTokens", "ttl_30m"]) : 0;
  const cacheWrite12h = ttlDetails ? numberFromKeys(ttlDetails, ["ttl_12h_tokens", "ttl12hTokens", "ttl_12h"]) : 0;
  const cacheWriteDeclared = numberFromKeys(target, ["cache_creation_input_tokens", "cacheCreationInputTokens", "cache_write_input_tokens", "cacheWriteInputTokens", "cache_write_tokens", "cacheWriteTokens"]) || (inputDetails ? numberFromKeys(inputDetails, ["cache_write_tokens", "cacheWriteTokens", "cache_creation_input_tokens", "cacheCreationInputTokens"]) : 0);
  const cacheCreation = Math.max(cacheWriteDeclared, cacheWrite30m + cacheWrite12h);
  if (input + cached + output + reasoning + total + cacheCreation === 0) return undefined;
  return {
    inputTokens: input,
    cachedInputTokens: cached,
    cacheCreationInputTokens: cacheCreation,
    cacheCreationInputTokens30m: cacheWrite30m,
    cacheCreationInputTokens12h: cacheWrite12h,
    outputTokens: output,
    reasoningTokens: reasoning,
    totalTokens: total || input + output + reasoning,
    cumulative,
  };
}

function applyFinalUsage(accumulator: CodexTokenAccumulator, usage: Omit<ExtractedTokenUsage, "cumulative" | "model">): void {
  accumulator.inputTokens = usage.inputTokens;
  accumulator.cachedInputTokens = usage.cachedInputTokens;
  accumulator.cacheCreationInputTokens = usage.cacheCreationInputTokens;
  accumulator.cacheCreationInputTokens30m = usage.cacheCreationInputTokens30m;
  accumulator.cacheCreationInputTokens12h = usage.cacheCreationInputTokens12h;
  accumulator.outputTokens = usage.outputTokens;
  accumulator.reasoningTokens = usage.reasoningTokens;
  accumulator.totalTokens = usage.totalTokens || usage.inputTokens + usage.outputTokens + usage.reasoningTokens;
}

function isValidTokenUsage(usage: ExtractedTokenUsage): boolean {
  return usage.inputTokens >= 0 && usage.cachedInputTokens >= 0 && usage.outputTokens >= 0 && usage.reasoningTokens >= 0 && usage.totalTokens >= 0;
}

function firstObject(...values: unknown[]): Record<string, unknown> | undefined {
  return values.find((value): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value));
}

function numberFromKeys(object: Record<string, unknown>, keys: string[]): number {
  for (const key of keys) {
    const value = object[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && Number.isFinite(Number(value))) return Number(value);
  }
  return 0;
}
