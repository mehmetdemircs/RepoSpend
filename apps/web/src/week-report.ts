import type { CostAnalysisResponse, WeeklyChange, WeeklyTotals } from "@repospend/types";
import { money, percent } from "./format";

export function cacheShare(w: WeeklyTotals) {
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
  if (a.unpricedRequests || b.unpricedRequests) {
    const start = new Date(Date.parse(w.previousWeek.from) + 1).toISOString().slice(0,10);
    const end = new Date(w.currentWeek.to).toISOString().slice(0,10);
    warnings.push("Set the date filter to " + start + " through " + end + " UTC and inspect pricing coverage in Historical rates. Whole dates can include extra hours.");
  }
  if (warnings.length) return { text: warnings.join(" "), warning: true };
  if (!a.sessionCount || !b.sessionCount) return { text: "One week has no dated usage. Check source coverage before interpreting the change.", warning: true };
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
    "Estimated API-equivalent cost at " + (mode === "current" ? "current rates." : "historical rates where available.") + " Unpriced requests contribute zero to driver amounts.",
  ];
  for (const [title, range, totals] of [["Latest", w.currentWeek, w.current], ["Previous", w.previousWeek, w.previous]] as const) {
    lines.push("", "## " + title + " seven days",
      utcMinute(Date.parse(range.from) + 1) + " through " + utcMinute(Date.parse(range.to)),
      "- Recorded tokens " + totals.totalTokens.toLocaleString("en-US") + " · sessions " + totals.sessionCount.toLocaleString("en-US") + " · missing token usage " + totals.missingUsageSessions,
      "- Known cost " + money(totals.pricedRequests ? totals.knownCostUsd : undefined) + " · priced " + totals.pricedRequests.toLocaleString("en-US") + " · unpriced " + totals.unpricedRequests.toLocaleString("en-US"),
      "- Cached share of input " + cacheShare(totals));
  }
  lines.push("", "## Change", "Tokens " + (w.current.totalTokens - w.previous.totalTokens).toLocaleString("en-US", {signDisplay:"always"}),
    "Known cost change " + (w.current.pricedRequests && w.previous.pricedRequests ? (w.deltaUsd > 0 ? "+" : w.deltaUsd < 0 ? "−" : "") + money(Math.abs(w.deltaUsd)) : "Unavailable"),
    "Only activity assignable to these dates is included.", weeklyAdvice(w));
  for (const [label, rows] of [["Repository", w.byRepo], ["Model", w.byModel], ["Agent", w.bySource]] as const) {
    lines.push("", "## " + label + " changes by absolute known cost difference (previous → latest)");
    rows.slice(0, 3).forEach((row, i) => lines.push("- " + label + " " + (i+1) + " · " + row.previousTokens.toLocaleString("en-US") + " → " + row.currentTokens.toLocaleString("en-US") + " tokens · " + money(row.previousCostUsd) + " → " + money(row.currentCostUsd)));
  }
  return lines.join("\n");
}
