import type { CostAnalysisResponse, CoverageCounts, PricingCoverageStatus, WeeklyChange, WeeklyTotals } from "@repospend/types";
import { costLabel, count, money, percent, unpricedUsage } from "./format";

const coverageWords: Array<[PricingCoverageStatus, string]> = [["exact", "exact"], ["inherited", "inherited"], ["override", "custom rate"], ["partial", "assumed rate"], ["free", "free"], ["unknown", "unpriced"]];

/** Requests per pricing status, such as "12 exact · 3 inherited · 1 unpriced", then aggregates by status, then sessions without token usage. */
export function coverageText(counts: CoverageCounts, missingUsageSessions = 0): string {
  const words = (by: NonNullable<CoverageCounts["aggregates"]>) => coverageWords.filter(([status]) => by[status]).map(([status, word]) => `${by[status]!.toLocaleString("en-US")} ${word}`);
  const parts = words(counts);
  if (counts.aggregates) parts.push(`aggregates: ${words(counts.aggregates).join(", ")}`);
  if (missingUsageSessions) parts.push(`${count(missingUsageSessions, "session")} missing usage`);
  return parts.join(" · ") || "no requests";
}

/** One week's money: $0 only when nothing ran or everything ran free, never because rates or usage are missing. */
export function periodCost(costUsd: number, counts: CoverageCounts, missingUsageSessions = 0): string {
  const { aggregates = {}, ...requests } = counts;
  const units = [...Object.values(requests), ...Object.values(aggregates)].reduce((sum, value) => sum + value, 0);
  const unpriced = (requests.unknown ?? 0) + (aggregates.unknown ?? 0);
  const nothingPriced = units === unpriced && (units > 0 || missingUsageSessions > 0);
  return costLabel({ estimatedCostUsd: nothingPriced ? undefined : costUsd, unpricedTokens: unpriced, unknownCostSessions: missingUsageSessions });
}

/** Why the cost change is withheld; empty when both weeks are complete. */
export function notComparableReason(w: WeeklyChange): string {
  if (w.deltaUsd !== undefined) return "";
  if (unpricedUsage(w.current) || unpricedUsage(w.previous)) return "Unpriced usage leaves these costs incomplete";
  if (w.current.missingUsageSessions || w.previous.missingUsageSessions) return "Sessions without token usage leave these costs incomplete";
  return "One week has no priced usage";
}

export function signedMoney(value: number): string {
  if (Math.abs(value) < 0.005) return money(0);
  return `${value > 0 ? "+" : "−"}${money(Math.abs(value))}`;
}

/** Cached share of input; unknown when no input was recorded, so missing data never reads as 0%. */
export function cacheShare(w: Pick<WeeklyTotals, "inputTokens" | "cachedInputTokens">) {
  return w.inputTokens ? percent(w.cachedInputTokens / w.inputTokens) : "Unknown";
}

export function weeklyAdvice(w: WeeklyChange) {
  return advise(w).text;
}

/** Caveats and falling cache reuse read as warnings, not good news. */
export function weeklyAdviceIsWarning(w: WeeklyChange) {
  return advise(w).warning;
}

function advise(w: WeeklyChange): { text: string; warning: boolean } {
  const a = w.current, b = w.previous;
  const warnings: string[] = [];
  if (a.missingUsageSessions || b.missingUsageSessions) warnings.push("Some sessions have no recorded token usage. Token and cost totals are incomplete. Check Data Sources.");
  if (unpricedUsage(a) || unpricedUsage(b)) {
    const start = new Date(Date.parse(w.previousWeek.from) + 1).toISOString().slice(0,10);
    const end = new Date(w.currentWeek.to).toISOString().slice(0,10);
    warnings.push("Set the date filter to " + start + " through " + end + " UTC and inspect pricing coverage in Historical rates. Whole dates can include extra hours.");
  }
  if (warnings.length) return { text: warnings.join(" "), warning: true };
  if (!a.totalTokens || !b.totalTokens) return { text: "One week has no dated usage. Check source coverage before interpreting the change.", warning: true };
  if (a.inputTokens && b.inputTokens && a.cachedInputTokens / a.inputTokens < b.cachedInputTokens / b.inputTokens)
    return { text: "Cache share fell. Open Efficiency for the same dates and check for repeated context.", warning: true };
  if (a.totalTokens > b.totalTokens) return { text: "Token use grew. Compare the largest repository changes with model and agent changes below.", warning: false };
  return { text: "Compare model and repository changes. A smaller workload can lower cost even when rates stay the same.", warning: false };
}

const utcMinute = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";

// Only numeric aggregates and fixed labels can enter the file. Driver IDs can be absolute paths.
export function weekReport(w: WeeklyChange, mode: CostAnalysisResponse["pricingMode"], demo: boolean) {
  const lines = [
    "# RepoSpend weekly report" + (demo ? " · fictional demo" : ""),
    "Selected sources, repositories and models. Sessions spanning both weeks count in each. Filter values and names omitted.",
    "Estimated API-equivalent cost at " + (mode === "current" ? "current rates." : "historical rates where available.") + " Known costs leave out unpriced usage; coverage counts requests by how they were priced. Aggregates are totals recorded without separate requests, so they are counted apart.",
  ];
  for (const [title, range, totals] of [["Latest", w.currentWeek, w.current], ["Previous", w.previousWeek, w.previous]] as const) {
    lines.push("", "## " + title + " seven days",
      utcMinute(Date.parse(range.from) + 1) + " through " + utcMinute(Date.parse(range.to)),
      "- Recorded tokens " + totals.totalTokens.toLocaleString("en-US") + " · sessions " + totals.sessionCount.toLocaleString("en-US") + " · missing token usage " + totals.missingUsageSessions,
      "- API-equivalent cost " + periodCost(totals.knownCostUsd, totals.coverage, totals.missingUsageSessions) + " · coverage " + coverageText(totals.coverage),
      "- Cached share of input " + cacheShare(totals));
  }
  lines.push("", "## Change", "Tokens " + (w.current.totalTokens - w.previous.totalTokens).toLocaleString("en-US", {signDisplay:"always"}),
    "Cost change " + (w.deltaUsd === undefined ? "not comparable. " + notComparableReason(w) + "." : signedMoney(w.deltaUsd)),
    "Only activity assignable to these dates is included.", weeklyAdvice(w));
  for (const [label, rows] of [["Repository", w.byRepo], ["Model", w.byModel], ["Agent", w.bySource]] as const) {
    lines.push("", "## " + label + " changes (previous → latest)");
    rows.slice(0, 3).forEach((row, i) => lines.push("- " + label + " " + (i+1) + " · " + row.previousTokens.toLocaleString("en-US") + " → " + row.currentTokens.toLocaleString("en-US") + " tokens · " + periodCost(row.previousCostUsd, row.previousCoverage, row.previousMissingUsageSessions) + " → " + periodCost(row.currentCostUsd, row.currentCoverage, row.currentMissingUsageSessions)
      + " · change " + (row.deltaUsd === undefined ? "not comparable" : signedMoney(row.deltaUsd)) + " · coverage " + coverageText(row.previousCoverage, row.previousMissingUsageSessions) + " → " + coverageText(row.currentCoverage, row.currentMissingUsageSessions)));
  }
  return lines.join("\n");
}
