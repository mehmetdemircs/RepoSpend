import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { CostAnalysisResponse } from "@repospend/types";
import { CachePanel, CommitPanel, TaskPanel } from "./cost-lab";
import { costGapNote, costGapText, unsplitTokens } from "./format";

const text = (node: React.ReactElement) => renderToStaticMarkup(node).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

it("explains every reason a cost reads as known", () => {
  expect(costGapText(0, 0, 0)).toBe("Estimate for recorded usage");
  expect(costGapText(0, 0, 1)).toBe("1 session has no token usage");
  expect(costGapText(50_000, 2, 3)).toBe("Leaves out 50K tokens that can't be priced in 2 sessions · 3 sessions have no token usage");
  expect(costGapNote({ unknownCostSessions: 2 })).toBe("Known subtotal: 2 sessions have no token usage. ");
  expect(costGapNote({ unpricedTokens: 40, unknownCostSessions: 1 })).toContain("40 tokens can't be priced");
  expect(costGapNote({})).toBe("");
});

it("keeps a token breakdown adding up when some turns have no split", () => {
  expect(unsplitTokens({ totalTokens: 212, inputTokens: 150, outputTokens: 40, reasoningTokens: 10 })).toBe(12);
  expect(unsplitTokens({ inputTokens: 1, outputTokens: 0, reasoningTokens: 0 })).toBe(0);
});

it("shows an unknown cache hit rate without input and a real 0% with it", () => {
  const row = { id: "m", label: "m", inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, unknownDurationWriteTokens: 0, hitRate: 0, readSavingsUsd: 0, writePremiumUsd: 0, netSavingsUsd: 0, pricedRequests: 0, unpricedRequests: 0 };
  const panel = (totals: typeof row, rows: Array<typeof row>) => text(<CachePanel cache={{ totals, byModel: rows, byRepo: rows, bySource: rows }} />);
  expect(panel(row, [])).toContain("|Cache hit rate|Unknown|No input split recorded|");
  expect(panel(row, [])).not.toContain("0%");
  const cold = { ...row, inputTokens: 100, pricedRequests: 1 };
  expect(panel(cold, [cold])).toContain("|Cache hit rate|0%|0 tokens read from cache|");
});

it("tells unpriced commit matches apart from no matches", () => {
  const commits: CostAnalysisResponse["commits"] = { status: "ok", windowHours: 24, reposConsidered: 1, reposRead: 1, reposSkipped: 0, commitCount: 1, commitsWithSpend: 0, matchedCostUsd: 0, matchedRequests: 2, matchedUnpricedRequests: 2, unmatchedCostUsd: 0, unmatchedRequests: 0, unmatchedUnpricedRequests: 0, medianCostPerCommitUsd: undefined, rows: [], notes: [] };
  const unpriced = text(<CommitPanel commits={commits} />);
  expect(unpriced).toContain("2 requests matched a commit but can&#x27;t be priced");
  expect(unpriced).not.toContain("No commits followed");
  expect(text(<CommitPanel commits={{ ...commits, matchedRequests: 0, matchedUnpricedRequests: 0 }} />)).toContain("No commits followed this usage");
});

it("keeps repo and source under the session title so the cost column fits", () => {
  const task = { sessionId: "s", title: "Fix parser", repoName: "alpha", sourceClient: "codex" as const, model: "m", startedAt: undefined, costUsd: 2, unpricedRequests: 1, totalTokens: 1, userPromptCount: 1, fileEditCount: 0 };
  const html = text(<TaskPanel onOpenSession={() => undefined} tasks={{ taskCount: 1, pricedTaskCount: 0, partialTaskCount: 1, unpricedTaskCount: 0, medianCostUsd: undefined, p90CostUsd: undefined, meanCostUsd: undefined, costPerPromptUsd: undefined, costPerEditUsd: undefined, top: [task] }} />);
  expect(html).toContain("|Most expensive sessions|Cost|");
  expect(html).toContain("|alpha · Codex · ");
  expect(html).toContain("|Known $2.00 USD|1 unpriced|");
});
