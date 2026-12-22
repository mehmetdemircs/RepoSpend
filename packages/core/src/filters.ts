import { requestTokens, unpricedTokensOf, type NormalizedUsage, type PricingRequest, type SessionModelUsage, type UsageFilters } from "@repospend/types";
import { defaultPricing, type PricingTable } from "./pricing.js";
import { priceRequests, pricingNotes, type PricedRequests } from "./sources/pricing-requests.js";

/**
 * `pricing` reprices sessions that a date filter cuts partway through; pass the same table the scan used
 * (the user's pricing) so sliced and whole sessions agree.
 */
export function filterUsage(sessions: NormalizedUsage[], filters: UsageFilters, pricing: PricingTable = defaultPricing): NormalizedUsage[] {
  const hasDateFilter = Boolean(filters.from || filters.to);
  const from = filters.from ? lowerBound(filters.from) : undefined;
  const to = filters.to ? upperBound(filters.to) : undefined;
  return sessions.flatMap((session) => {
    if (!matchesAny(session.sourceClient, filters.source)) return [];
    if (!matchesAny(session.sourceApp, filters.sourceApp)) return [];
    if (!matchesRepo(session, filters.repo)) return [];
    const dated = hasDateFilter ? sliceSessionByTime(session, from, to, pricing) : session;
    // Match models after the date slice, so a session whose selected model only ran outside the window drops out.
    return dated && matchesModel(dated, filters.model) ? [projectModelFilter(dated, filters.model, pricing)] : [];
  });
}

/**
 * The part of a session inside [fromMs, toMs] (inclusive). When every request is timed and the requests account
 * for all session tokens, requests are kept or dropped individually, so a session that started days earlier still
 * shows the requests it made inside the window. Otherwise the session start time decides for the whole session
 * (undated sessions are excluded). A partial slice keeps the session identity (id, start time, metadata) and
 * reprices only the kept requests with `pricing`.
 */
export function sliceSessionByTime(session: NormalizedUsage, fromMs: number | undefined, toMs: number | undefined, pricing: PricingTable): NormalizedUsage | undefined {
  const inRange = (ms: number) => (fromMs === undefined || ms >= fromMs) && (toMs === undefined || ms <= toMs);
  const timed = timedRequests(session);
  if (!timed) {
    const startedAt = timestamp(session.startedAt);
    return startedAt !== undefined && inRange(startedAt) ? session : undefined;
  }
  const kept = timed.filter((entry) => inRange(entry.ms));
  if (kept.length === timed.length) return session;
  return kept.length ? sessionWithRequests(session, kept.map((entry) => entry.request), pricing) : undefined;
}

/** Requests with parsed times, or undefined when any request is untimed or requests don't sum to the session's tokens. */
export function timedRequests(session: NormalizedUsage): Array<{ request: PricingRequest; ms: number }> | undefined {
  const requests = session.pricingRequests;
  if (!requests?.length) return undefined;
  const timed: Array<{ request: PricingRequest; ms: number }> = [];
  let tokens = 0;
  for (const request of requests) {
    const ms = timestamp(request.timestamp);
    if (ms === undefined) return undefined;
    timed.push({ request, ms });
    tokens += requestTokens(request);
  }
  return tokens === session.totalTokens ? timed : undefined;
}

/** The same session narrowed to a subset of its requests: token totals, per-model slices and cost come from those requests only. */
export function sessionWithRequests(session: NormalizedUsage, requests: PricingRequest[], pricing: PricingTable, stale = sessionPricingNotes(session, pricing)): NormalizedUsage {
  const priced = priceRequests(requests, pricing);
  const sum = (key: "inputTokens" | "cachedInputTokens" | "outputTokens" | "reasoningTokens") => requests.reduce((total, request) => total + request[key], 0);
  const optionalSum = (key: "cacheCreationInputTokens" | "cacheCreationInputTokens5m" | "cacheCreationInputTokens1h" | "cacheCreationInputTokens30m" | "cacheCreationInputTokens12h") =>
    session[key] === undefined && requests.every((request) => request[key] === undefined) ? undefined : requests.reduce((total, request) => total + (request[key] ?? 0), 0);
  const reasoningTokens = sum("reasoningTokens");
  const inputTokens = sum("inputTokens");
  const outputTokens = sum("outputTokens");
  const slices = priced.modelUsage ?? [];
  return {
    ...session,
    // The representative model must come from the retained requests.
    model: slices.length && !slices.some((entry) => sameBaseModel(entry.model, session.model))
      ? slices.reduce((best, entry) => (entry.totalTokens > best.totalTokens ? entry : best)).model
      : session.model,
    pricingRequests: requests,
    // Rebuilt from the retained requests, even when the source omitted slices for the whole session.
    modelUsage: priced.modelUsage,
    inputTokens,
    cachedInputTokens: sum("cachedInputTokens"),
    cacheCreationInputTokens: optionalSum("cacheCreationInputTokens"),
    cacheCreationInputTokens5m: optionalSum("cacheCreationInputTokens5m"),
    cacheCreationInputTokens1h: optionalSum("cacheCreationInputTokens1h"),
    cacheCreationInputTokens30m: optionalSum("cacheCreationInputTokens30m"),
    cacheCreationInputTokens12h: optionalSum("cacheCreationInputTokens12h"),
    outputTokens,
    reasoningTokens,
    reasoningOutputTokens: reasoningTokens,
    totalTokens: requests.reduce((total, request) => total + requestTokens(request), 0),
    estimatedCostUsd: priced.costUsd,
    unpricedTokens: priced.unpricedTokens,
    warnings: retainedWarnings(session, priced, stale),
  };
}

/** Pricing warnings and assumptions describe the retained requests only; source warnings are kept. */
function retainedWarnings(session: NormalizedUsage, priced: PricedRequests, stale: Set<string>): string[] {
  return [...new Set([...session.warnings.filter((warning) => !stale.has(warning)), ...pricingNotes(priced)])];
}

/** Pricing notes the whole session's requests produce. Compute once when splitting a session into many slices. */
export function sessionPricingNotes(session: NormalizedUsage, pricing: PricingTable): Set<string> {
  return new Set(session.warnings.length ? pricingNotes(priceRequests(session.pricingRequests ?? [], pricing)) : []);
}

// When a model filter is active, a session with per-model usage only contributes the
// slices the user selected. The session keeps its identity (one row, one count) while
// token and cost totals reflect the chosen models, so filtered summaries, rollups, and
// exports never include the unselected models' usage.
function projectModelFilter(session: NormalizedUsage, filter: UsageFilters["model"], pricing: PricingTable): NormalizedUsage {
  const values = filterValues(filter);
  if (!values.length) return session;
  if (!session.modelUsage?.length) {
    // Request-level data can still mix models when no per-model slices exist.
    return session.pricingRequests?.length ? { ...session, pricingRequests: session.pricingRequests.filter((request) => modelValueMatches(request.model, values)) } : session;
  }
  const slices = session.modelUsage.filter((entry) => modelValueMatches(entry.model, values));
  const pricingRequests = session.pricingRequests?.filter((request) => modelValueMatches(request.model, values));
  const reasoningTokens = sumSlices(slices, "reasoningTokens");
  return {
    ...session,
    // The representative model must belong to the selected usage: keep the original
    // model when it is selected, otherwise use the first matching slice's model.
    model: session.model !== undefined && slices.some((entry) => sameBaseModel(entry.model, session.model)) ? session.model : slices[0]?.model,
    modelUsage: slices,
    pricingRequests,
    // Dropped models take their pricing notes with them.
    warnings: pricingRequests && slices.length < session.modelUsage.length ? retainedWarnings(session, priceRequests(pricingRequests, pricing), sessionPricingNotes(session, pricing)) : session.warnings,
    inputTokens: sumSlices(slices, "inputTokens"),
    cachedInputTokens: sumSlices(slices, "cachedInputTokens"),
    cacheCreationInputTokens: sumSlices(slices, "cacheCreationInputTokens"),
    cacheCreationInputTokens5m: sumSlices(slices, "cacheCreationInputTokens5m"),
    cacheCreationInputTokens1h: sumSlices(slices, "cacheCreationInputTokens1h"),
    cacheCreationInputTokens30m: sumSlices(slices, "cacheCreationInputTokens30m"),
    cacheCreationInputTokens12h: sumSlices(slices, "cacheCreationInputTokens12h"),
    outputTokens: sumSlices(slices, "outputTokens"),
    reasoningTokens,
    reasoningOutputTokens: reasoningTokens,
    totalTokens: sumSlices(slices, "totalTokens"),
    estimatedCostUsd: slices.some((entry) => entry.estimatedCostUsd !== undefined) ? sumSlices(slices, "estimatedCostUsd") : undefined,
    unpricedTokens: slices.reduce((total, entry) => total + unpricedTokensOf(entry), 0) || undefined,
  };
}

// Claude fast mode is priced as `<model>-fast-mode` but is the same model: the base filter keeps it at its fast price.
function modelValueMatches(model: string | undefined, values: string[]): boolean {
  return values.includes(model ?? "unknown-model") || (model !== undefined && values.includes(baseModel(model)));
}

function sameBaseModel(a: string | undefined, b: string | undefined): boolean {
  return a !== undefined && b !== undefined && baseModel(a) === baseModel(b);
}

function baseModel(model: string): string {
  return model.endsWith("-fast-mode") ? model.slice(0, -"-fast-mode".length) : model;
}

function sumSlices(slices: SessionModelUsage[], key: "inputTokens" | "cachedInputTokens" | "cacheCreationInputTokens" | "cacheCreationInputTokens5m" | "cacheCreationInputTokens1h" | "cacheCreationInputTokens30m" | "cacheCreationInputTokens12h" | "outputTokens" | "reasoningTokens" | "totalTokens" | "estimatedCostUsd"): number {
  return slices.reduce((total, entry) => total + (entry[key] ?? 0), 0);
}

function matchesAny(value: string | undefined, filter: UsageFilters["source"]): boolean {
  const values = filterValues(filter);
  if (!values.length) return true;
  return value !== undefined && values.includes(value);
}

function matchesRepo(session: NormalizedUsage, filter: UsageFilters["repo"]): boolean {
  const values = filterValues(filter);
  if (!values.length) return true;
  return values.includes(session.repoName) || values.includes(session.repoRoot) || Boolean(session.worktreeRoot && values.includes(session.worktreeRoot));
}

function matchesModel(session: NormalizedUsage, filter: UsageFilters["model"]): boolean {
  const values = filterValues(filter);
  if (!values.length) return true;
  const units = session.modelUsage?.length ? session.modelUsage : session.pricingRequests;
  return units?.length ? units.some((unit) => modelValueMatches(unit.model, values)) : modelValueMatches(session.model, values);
}

function filterValues(filter: string | string[] | undefined): string[] {
  if (!filter) return [];
  return Array.isArray(filter) ? filter.filter(Boolean) : filter.split(",").map((value) => value.trim()).filter(Boolean);
}

export function timestamp(value?: string): number | undefined {
  if (!value) return undefined;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? undefined : parsed;
}

export function lowerBound(value: string): number | undefined {
  return timestamp(value.includes("T") ? value : `${value}T00:00:00.000Z`);
}

export function upperBound(value: string): number | undefined {
  return timestamp(value.includes("T") ? value : `${value}T23:59:59.999Z`);
}
