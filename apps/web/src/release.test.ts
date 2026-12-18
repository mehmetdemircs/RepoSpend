import { expect, it } from "vitest";
import type { WeeklyChange } from "@repospend/types";
import { benchmarks, score } from "./value-index";
import { weekReport, weeklyAdvice } from "./week-report";

it("matches the dated Value Index example and keeps unranked efforts visible", () => {
  expect(benchmarks).toHaveLength(77);
  expect(new Set(benchmarks.map(r=>r.model+"/"+r.effort)).size).toBe(77);
  const sol = benchmarks.find(r=>r.model==="gpt-6.2-sol" && r.effort==="Medium")!;
  expect(score(sol,"Balanced").toFixed(1)).toBe("57.0");
  expect(score(sol,"Performance")).toBeCloseTo(50.575);
  expect(score(sol,"Budget")).toBeGreaterThan(score(sol,"Balanced"));
  expect(benchmarks.filter(r=>r.effort==="Low")).toHaveLength(13);
  expect(benchmarks.filter(r=>r.effort==="Low" && r.qualified).map(r=>r.model)).toEqual(["gpt-6.2-sol","claude-fable-5-2"]);
});

it("exports numeric weekly evidence without driver names, IDs, paths or raw usage", () => {
  const rows = [{id:"/Users/private",label:"private project",previousTokens:3,currentTokens:15,currentCostUsd:0,previousCostUsd:2,deltaUsd:-2}];
  const current = {sessionCount:1,missingUsageSessions:0,totalTokens:15,inputTokens:10,cachedInputTokens:2,knownCostUsd:0,pricedRequests:0,unpricedRequests:1};
  const weekly: WeeklyChange = {
    current, previous:{...current,totalTokens:3,inputTokens:3,cachedInputTokens:2,knownCostUsd:2,pricedRequests:1,unpricedRequests:0},
    previousWeek:{from:"2026-12-01T23:59:59.999Z",to:"2026-12-08T23:59:59.999Z"},
    currentWeek:{from:"2026-12-08T23:59:59.999Z",to:"2026-12-15T23:59:59.999Z"},
    byRepo:rows,bySource:rows,byModel:rows,undatedRequests:2,deltaUsd:-2,
  };
  const text = weekReport(weekly,"current",true);
  expect(text).not.toMatch(/private|Users|pricingRequests/);
  expect(text).toContain("2026-12-09 00:00 UTC through 2026-12-15 23:59 UTC");
  expect(text).toContain("fictional demo");
  expect(text).toContain("Repository 1");
  expect(text).toContain("Known cost change Unavailable");
  expect(text).not.toContain("Undated requests excluded");
  expect(text).toContain("2026-12-02 through 2026-12-15 UTC");
  const incomplete = weekReport({...weekly,current:{...current,missingUsageSessions:1}},"current",false);
  expect(incomplete).toContain("missing token usage 1");
  expect(incomplete).toContain("totals are incomplete");
  expect(incomplete).toContain("2026-12-02 through 2026-12-15 UTC and inspect pricing coverage in Historical rates");
  expect(weeklyAdvice(weekly)).toContain("pricing coverage");
  expect(weeklyAdvice({...weekly,current:{...current,unpricedRequests:0,pricedRequests:1}})).toContain("Cache share fell");
});
