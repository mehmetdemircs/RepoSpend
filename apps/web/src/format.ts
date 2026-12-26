export function formatDuration(durationMs?: number): string {
  if (durationMs === undefined) return "Unknown";
  const minutes = Math.round(durationMs / 60_000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
}

export function formatDateTime(value?: string): string {
  if (!value) return "Unknown";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** Table-friendly date and time; the year only appears when it is not the current one. */
export function formatShortDateTime(value?: string, now = new Date()): string {
  if (!value) return "Unknown";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

export function shortPath(value: string): string {
  return value.replace(/^\/Users\/[^/]+/, "~");
}

export function money(value?: number): string {
  if (value === undefined) return "Not priced";
  if (value > 0 && value < 0.01) return "<$0.01 USD";
  return `${currency(value, 2, 2)} USD`;
}

/** What a cost figure may leave out; sessions, model slices and usage groups all fit. */
export type CostCoverage = { unpricedTokens?: number | undefined; unknownCostSessions?: number | undefined };

export function hasCostGap(unit: CostCoverage): boolean {
  return (unit.unpricedTokens ?? 0) > 0 || (unit.unknownCostSessions ?? 0) > 0;
}

/** Money for one unit: "Known $X" when the figure is a subtotal, "Not priced" when nothing has a rate. */
export function costLabel(unit: CostCoverage & { estimatedCostUsd: number | undefined }): string {
  const label = money(unit.estimatedCostUsd);
  return unit.estimatedCostUsd !== undefined && hasCostGap(unit) ? `Known ${label}` : label;
}

/** What a total leaves out; `emptySessions` are sessions with no recorded token usage. */
export function costGapText(gapTokens: number, gapSessions: number, emptySessions: number): string {
  return [
    gapTokens ? `Leaves out ${tokens(gapTokens)} that can't be priced in ${count(gapSessions, "session")}` : "",
    emptySessions ? noUsageText(emptySessions) : "",
  ].filter(Boolean).join(" · ") || "Estimate for recorded usage";
}

/** Why a cost reads "Known $X"; empty when it is complete. */
export function costGapNote(unit: CostCoverage): string {
  if (unit.unpricedTokens) return `Known subtotal: ${tokens(unit.unpricedTokens)} can't be priced and are left out. `;
  return unit.unknownCostSessions ? `Known subtotal: ${noUsageText(unit.unknownCostSessions)}. ` : "";
}

function noUsageText(sessions: number): string {
  return `${count(sessions, "session")} ${sessions === 1 ? "has" : "have"} no token usage`;
}

/** Recorded tokens without an input/output split, so a breakdown still adds up to the total. */
export function unsplitTokens(unit: { totalTokens?: number | undefined; inputTokens: number; outputTokens: number; reasoningTokens: number }): number {
  return Math.max((unit.totalTokens ?? 0) - unit.inputTokens - unit.outputTokens - unit.reasoningTokens, 0);
}

export function moneyExact(value?: number): string {
  return value === undefined ? "Not priced" : `${currency(value, 2, 6)} USD`;
}

export function tokens(value: number): string {
  return `${compactNumber(value)} ${pluralize("token", value)}`;
}

export function tokensExact(value: number): string {
  return `${new Intl.NumberFormat().format(value)} ${pluralize("token", value)}`;
}

export function tokensCompact(value: number): string {
  return compactNumber(value);
}

export function count(value: number, noun: string): string {
  return `${compactNumber(value)} ${pluralize(noun, value)}`;
}

/** Recorded requests, then aggregates (usage recorded without its separate requests), which are never counted as requests. */
export function usageCount(requests: number, aggregates: number, prefix = ""): string {
  const parts = [requests || !aggregates ? count(requests, `${prefix}request`) : "", aggregates ? count(aggregates, `${prefix}aggregate`) : ""];
  return parts.filter(Boolean).join(" + ");
}

/** A short note such as "3 unpriced", or "3 requests + 1 aggregate unpriced" when the gap is not only requests. */
export function usageNote(requests: number, aggregates: number, word: string): string {
  return `${aggregates ? usageCount(requests, aggregates) : compactNumber(requests)} ${word}`;
}

type PricedCounts = { pricedRequests: number; pricedAggregates: number; unpricedRequests: number; unpricedAggregates: number };
export const hasPricedUsage = (usage: Pick<PricedCounts, "pricedRequests" | "pricedAggregates">) => usage.pricedRequests + usage.pricedAggregates > 0;
/** Everything left out of a cost, whether requests or aggregates. */
export const unpricedUsage = (usage: Pick<PricedCounts, "unpricedRequests" | "unpricedAggregates">) => usage.unpricedRequests + usage.unpricedAggregates;

export function countExact(value: number, noun: string): string {
  return `${new Intl.NumberFormat().format(value)} ${pluralize(noun, value)}`;
}

export function percent(value: number): string {
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value * 100)}%`;
}

export function percentExact(value: number): string {
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(value * 100)}%`;
}

export function currencyCompact(value: unknown): string {
  // Sub-dollar axis ticks need cents: $0.15 and $0.45 must not both round to one decimal.
  if (typeof value !== "number") return "Unknown";
  return Math.abs(value) < 10 ? currency(value, 0, 2) : currency(value, 0, 1, true);
}

export function formatRate(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 4, minimumFractionDigits: 2 }).format(value);
}

export function compactNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(value);
  const units = [
    { threshold: 1_000_000_000_000, suffix: "T" },
    { threshold: 1_000_000_000, suffix: "B" },
    { threshold: 1_000_000, suffix: "M" },
    { threshold: 1_000, suffix: "K" },
  ];
  const unit = units.find((item) => absolute >= item.threshold);
  if (!unit) return new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value);
  const scaled = absolute / unit.threshold;
  const formatted = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(scaled);
  return `${sign}${formatted}${unit.suffix}`;
}

function currency(value: number, minimumFractionDigits: number, maximumFractionDigits: number, compact = false): string {
  if (compact) return `$${compactNumber(value)}`;
  return `$${new Intl.NumberFormat(undefined, {
    maximumFractionDigits,
    minimumFractionDigits,
  }).format(value)}`;
}

function pluralize(noun: string, value: number): string {
  if (value === 1) return noun;
  if (noun.endsWith("s")) return noun;
  if (noun.endsWith("y") && !/[aeiou]y$/i.test(noun)) return `${noun.slice(0, -1)}ies`;
  return `${noun}s`;
}
