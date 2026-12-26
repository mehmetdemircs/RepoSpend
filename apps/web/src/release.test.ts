import { expect, it } from "vitest";
import type { WeeklyChange } from "@repospend/types";
import { benchmarks, score } from "./value-index";
import { assumptionText, spendLabel } from "./cost-lab";
import { coverageText, periodCost, weekReport, weeklyAdvice } from "./week-report";

it("matches the dated Value Index example and keeps unranked efforts visible", () => {
  expect(benchmarks).toHaveLength(76);
  expect(new Set(benchmarks.map(r=>r.model+"/"+r.effort)).size).toBe(76);
  const sol = benchmarks.find(r=>r.model==="gpt-6.2-sol" && r.effort==="Medium")!;
  expect(score(sol,"Balanced").toFixed(1)).toBe("55.2");
  expect(score(sol,"Performance")).toBeCloseTo(49.735);
  expect(score(sol,"Budget")).toBeGreaterThan(score(sol,"Balanced"));
  expect(benchmarks.filter(r=>r.effort==="Low")).toHaveLength(15);
  expect(benchmarks.filter(r=>r.effort==="Low" && r.qualified).map(r=>r.model)).toEqual(["gpt-6.2-sol","claude-fable-5-2","claude-opus-5-6","claude-sonnet-5-6"]);
});

it("exports numeric weekly evidence without driver names, IDs, paths or raw usage", () => {
  const rows = [{id:"/Users/private",label:"private project",previousTokens:3,currentTokens:15,currentCostUsd:0,previousCostUsd:2,deltaUsd:undefined,previousCoverage:{inherited:1},currentCoverage:{unknown:1},currentMissingUsageSessions:0,previousMissingUsageSessions:0}];
  const current = {sessionCount:1,missingUsageSessions:0,totalTokens:15,inputTokens:10,cachedInputTokens:2,knownCostUsd:0,pricedRequests:0,unpricedRequests:1,pricedAggregates:0,unpricedAggregates:0,coverage:{unknown:1}};
  const weekly: WeeklyChange = {
    current, previous:{...current,totalTokens:3,inputTokens:3,cachedInputTokens:2,knownCostUsd:2,pricedRequests:1,unpricedRequests:0,pricedAggregates:0,unpricedAggregates:0,coverage:{inherited:1}},
    previousWeek:{from:"2026-12-01T23:59:59.999Z",to:"2026-12-08T23:59:59.999Z"},
    currentWeek:{from:"2026-12-08T23:59:59.999Z",to:"2026-12-15T23:59:59.999Z"},
    byRepo:rows,bySource:rows,byModel:rows,undatedRequests:2,undatedAggregates:0,deltaUsd:undefined,
  };
  const text = weekReport(weekly,"current",true);
  expect(text).not.toMatch(/private|Users|pricingRequests/);
  expect(text).toContain("2026-12-09 00:00 UTC through 2026-12-15 23:59 UTC");
  expect(text).toContain("fictional demo");
  expect(text).toContain("Repository 1");
  expect(text).toContain("Cost change not comparable. Unpriced usage leaves these costs incomplete.");
  expect(text).toContain("- Model 1 · 3 → 15 tokens · $2.00 USD → Not priced · change not comparable · coverage 1 inherited → 1 unpriced");
  expect(text).not.toMatch(/contribute zero/);
  expect(text).not.toContain("Undated requests excluded");
  expect(text).toContain("2026-12-02 through 2026-12-15 UTC");
  const incomplete = weekReport({...weekly,current:{...current,missingUsageSessions:1}},"current",false);
  expect(incomplete).toContain("missing token usage 1");
  expect(incomplete).toContain("totals are incomplete");
  expect(incomplete).toContain("2026-12-02 through 2026-12-15 UTC and inspect pricing coverage in Historical rates");
  expect(weeklyAdvice(weekly)).toContain("pricing coverage");
  expect(weeklyAdvice({...weekly,current:{...current,unpricedRequests:0,pricedRequests:1}})).toContain("Cache share fell");
  const localOnly = {...current,sessionCount:2,totalTokens:0,inputTokens:0,cachedInputTokens:0,unpricedRequests:0,coverage:{}};
  expect(weeklyAdvice({...weekly,current:localOnly})).toContain("One week has no dated usage");
  expect(weekReport({...weekly,current:localOnly},"current",false)).toContain("sessions 2 · missing token usage 0");
  const complete = rows.map(row=>({...row,currentCostUsd:5,deltaUsd:3,currentCoverage:{exact:1}}));
  const compared = weekReport({...weekly,deltaUsd:3,current:{...current,knownCostUsd:5,pricedRequests:1,unpricedRequests:0,pricedAggregates:0,unpricedAggregates:0,coverage:{exact:1}},byModel:complete},"current",false);
  expect(compared).toContain("Cost change +$3.00 USD");
  expect(compared).toContain("$2.00 USD → $5.00 USD · change +$3.00 USD · coverage 1 inherited → 1 exact");
});

it("reports a driver with missing usage as not comparable, never as a drop to $0", () => {
  const totals = {sessionCount:1,missingUsageSessions:0,totalTokens:3,inputTokens:3,cachedInputTokens:0,knownCostUsd:2,pricedRequests:1,unpricedRequests:0,pricedAggregates:0,unpricedAggregates:0,coverage:{exact:1}};
  const row = {id:"/r",label:"r",previousTokens:3,currentTokens:0,previousCostUsd:2,currentCostUsd:0,deltaUsd:undefined,previousCoverage:{exact:1},currentCoverage:{},previousMissingUsageSessions:0,currentMissingUsageSessions:1};
  const text = weekReport({
    previous:totals, current:{...totals,totalTokens:0,inputTokens:0,knownCostUsd:0,pricedRequests:0,coverage:{},missingUsageSessions:1},
    previousWeek:{from:"2026-12-01T23:59:59.999Z",to:"2026-12-08T23:59:59.999Z"}, currentWeek:{from:"2026-12-08T23:59:59.999Z",to:"2026-12-15T23:59:59.999Z"},
    byRepo:[row],bySource:[],byModel:[],undatedRequests:0,undatedAggregates:0,deltaUsd:undefined,
  },"current",false);
  expect(text).toContain("$2.00 USD → Not priced · change not comparable · coverage 1 exact → 1 session missing usage");
});

it("keeps a known $0 for commits with free and unpriced requests", () => {
  expect(spendLabel(0,2,1)).toBe("Known $0.00 USD");
  expect(spendLabel(0,1,1)).toBe("Not priced");
  expect(spendLabel(0,0,0)).toBe("$0.00 USD");
  expect(spendLabel(3,2,0)).toBe("$3.00 USD");
});

it("labels a week's cost by its coverage and never shows unknown as zero", () => {
  expect(periodCost(0,{})).toBe("$0.00 USD");
  expect(periodCost(0,{free:2})).toBe("$0.00 USD");
  expect(periodCost(0,{unknown:2})).toBe("Not priced");
  expect(periodCost(0,{},1)).toBe("Not priced");
  expect(periodCost(4,{exact:3,unknown:1})).toBe("Known $4.00 USD");
  expect(coverageText({unknown:1,inherited:3,exact:12})).toBe("12 exact · 3 inherited · 1 unpriced");
  expect(coverageText({})).toBe("no requests");
  // Aggregates are named apart, and count toward what a week's cost knows.
  expect(coverageText({exact:5,aggregates:{exact:1,free:1}})).toBe("5 exact · aggregates: 1 exact, 1 free");
  expect(periodCost(2,{aggregates:{exact:1}})).toBe("$2.00 USD");
  expect(periodCost(2,{exact:1,aggregates:{unknown:1}})).toBe("Known $2.00 USD");
  expect(periodCost(0,{aggregates:{unknown:1}})).toBe("Not priced");
});

it("spells out cache lifetimes a What-if target does not publish", () => {
  expect(assumptionText("cache_ttl:1h:12h")).toBe("1-hour cache writes use the 12-hour rate because this card has no 1-hour rate.");
  expect(assumptionText("cache_ttl:5m:unspecified")).toContain("general write rate");
  expect(assumptionText("cache_ttl:unrecorded:default")).toContain("without a recorded lifetime");
  expect(assumptionText("cache_writes_at_input_rate")).toContain("plain input rate");
  expect(assumptionText("same_token_counts")).toBeUndefined();
});
