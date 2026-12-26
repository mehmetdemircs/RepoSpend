import { afterEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { CostAnalysisResponse } from "@repospend/types";
import { assumptionText, CachePanel, CommitPanel, CoveragePanel, rankedModels, SimulationDetail, Simulator, TaskPanel } from "./cost-lab";
import { rtkKey, rtkReports, rtkUnreadable, analysisKey, analysisReports, openingComparison, settleComparison, startingTargets } from "./reports";
import { modelName } from "./ui-utils";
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
  const row = { id: "m", label: "m", inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, unknownDurationWriteTokens: 0, hitRate: 0, readSavingsUsd: 0, writePremiumUsd: 0, netSavingsUsd: 0, pricedRequests: 0, pricedAggregates: 0, unpricedRequests: 0, unpricedAggregates: 0 };
  const panel = (totals: typeof row, rows: Array<typeof row>) => text(<CachePanel cache={{ totals, byModel: rows, byRepo: rows, bySource: rows }} />);
  expect(panel(row, [])).toContain("|Cache hit rate|Unknown|No input split recorded|");
  expect(panel(row, [])).not.toContain("0%");
  const cold = { ...row, inputTokens: 100, pricedRequests: 1 };
  expect(panel(cold, [cold])).toContain("|Cache hit rate|0%|0 tokens read from cache|");
});

it("tells unpriced commit matches apart from no matches", () => {
  const commits: CostAnalysisResponse["commits"] = { status: "ok", windowHours: 24, reposConsidered: 1, reposRead: 1, reposSkipped: 0, commitCount: 1, commitsWithSpend: 0, matchedCostUsd: 0, matchedRequests: 2, matchedAggregates: 0, matchedUnpricedRequests: 2, matchedUnpricedAggregates: 0, unmatchedCostUsd: 0, unmatchedRequests: 0, unmatchedAggregates: 0, unmatchedUnpricedRequests: 0, unmatchedUnpricedAggregates: 0, medianCostPerCommitUsd: undefined, rows: [], notes: [] };
  const unpriced = text(<CommitPanel commits={commits} />);
  expect(unpriced).toContain("2 requests matched a commit but can&#x27;t be priced");
  expect(unpriced).not.toContain("No commits followed");
  expect(text(<CommitPanel commits={{ ...commits, matchedRequests: 0, matchedUnpricedRequests: 0 }} />)).toContain("No commits followed this usage");
});

it("keeps repo and source under the session title so the cost column fits", () => {
  const task = { sessionId: "s", title: "Fix parser", repoName: "alpha", sourceClient: "codex" as const, model: "m", startedAt: undefined, costUsd: 2, unpricedRequests: 1, unpricedAggregates: 0, totalTokens: 1, userPromptCount: 1, fileEditCount: 0 };
  const html = text(<TaskPanel onOpenSession={() => undefined} tasks={{ taskCount: 1, pricedTaskCount: 0, partialTaskCount: 1, unpricedTaskCount: 0, medianCostUsd: undefined, p90CostUsd: undefined, meanCostUsd: undefined, costPerPromptUsd: undefined, costPerEditUsd: undefined, top: [task] }} />);
  expect(html).toContain("|Most expensive sessions|Cost|");
  expect(html).toContain("|alpha · Codex · ");
  expect(html).toContain("|Known $2.00 USD|1 unpriced|");
});

const startWith = (recommendedModels: string[], used: string[]) => ({ recommendedModels, whatIfModels: recommendedModels, coverage: { rows: used.map((model) => ({ model })) } }) as Parameters<typeof startingTargets>[1];

it("opens on the saved models, also outside the recommended ones, otherwise on a current model not used yet", () => {
  expect(startingTargets(["claude-3-5-haiku", "gpt-6-luna"], startWith(["gpt-6.3-astra", "gpt-6-luna"], []))).toEqual(["claude-3-5-haiku", "gpt-6-luna"]);
  expect(startingTargets([], startWith(["gpt-6.3-astra", "gpt-6-luna"], ["gpt-6.3-astra"]))).toEqual(["gpt-6-luna"]);
  expect(startingTargets([], startWith(["gpt-6.3-astra"], ["gpt-6.3-astra"]))).toEqual(["gpt-6.3-astra"]);
  expect(startingTargets([], startWith([], []))).toEqual([]);
});

it("treats a dated, provider-prefixed or effort-suffixed ID as the model it is priced as", () => {
  const current = ["gpt-6.3-astra", "claude-opus-5-6", "gpt-6-luna"];
  for (const alias of ["openai/gpt-6.3-astra", "gpt-6.3-astra-2026-12-11", "GPT-6.3-Astra"]) expect(startingTargets([], startWith(current, [alias])), alias).toEqual(["claude-opus-5-6"]);
  expect(startingTargets([], startWith(current, ["gpt-6.3-astra", "claude-opus-5-6-20261215"]))).toEqual(["gpt-6-luna"]);
  // An unrelated model uses up nothing, and a saved choice stays even when an alias of it was used.
  expect(startingTargets([], startWith(current, ["mystery-model"]))).toEqual(["gpt-6.3-astra"]);
  expect(startingTargets(["claude-opus-5-6"], startWith(current, ["claude-opus-5-6-20261215"]))).toEqual(["claude-opus-5-6"]);
});

it("ranks recorded models by tokens across their rows", () => {
  expect(rankedModels([{ model: "a", totalTokens: 5 }, { model: "b", totalTokens: 8 }, { model: "a", totalTokens: 4 }])).toEqual(["a", "b"]);
});

it("names known models and leaves other ids as recorded", () => {
  expect(["gpt-6-luna", "claude-opus-5-6", "claude-3-5-haiku", "claude-opus-5-6-fast-mode", "gemini-4-neon", "gemini-helium", "mai-code-2-flash", "qwen3-coder:30b", "acme/gpt-x"].map(modelName)).toEqual([
    "GPT-6 Luna", "Claude Opus 5.6", "Claude 3.5 Haiku", "Claude Opus 5.6 (fast)", "Gemini 4 Neon", "Gemini Helium", "MAI Code 2 Flash", "qwen3-coder:30b", "acme/gpt-x"]);
});

it("keeps release dates readable in model names", () => {
  expect(["gpt-4.1-2025-04-14", "gpt-5-2025-08-07", "gpt-4o-2024-08-06", "gemini-2.5-pro-preview-05-06", "claude-sonnet-4-5-20250929", "claude-opus-4-5-20251101-fast-mode"].map(modelName)).toEqual([
    "GPT-4.1 2025-04-14", "GPT-5 2025-08-07", "GPT-4o 2024-08-06", "Gemini 2.5 Pro Preview 05-06", "Claude Sonnet 4.5 20250929", "Claude Opus 4.5 20251101 (fast)"]);
});

it("explains a local $0 rate for model names that contain a colon", () => {
  expect(assumptionText("local_zero:ollama/qwen3-coder:30b")).toBe("ollama/qwen3-coder:30b counts as $0 because you run it yourself.");
});

const offers = (recommendedModels: string[], used: string[], pricedRequests = 1, pricedAggregates = 0) => ({ ...startWith(recommendedModels, used), whatIfModels: [...recommendedModels, "older"], totals: { pricedRequests, pricedAggregates } }) as unknown as CostAnalysisResponse;

it("drops only the choices a scope no longer has", () => {
  const analysis = offers(["a", "b"], ["used"]);
  const kept = { targets: ["older", "a"], from: "used" };
  expect(settleComparison(kept, analysis, false)).toBe(kept);
  expect(settleComparison({ targets: ["gone", "b"], from: "gone" }, analysis, false)).toEqual({ targets: ["b"], from: "" });
  // Opening keeps a Value Index pick that is not recommended, and replaces one with no rate any more.
  expect(settleComparison({ targets: ["older"], from: "" }, analysis, true).targets).toEqual(["older"]);
  expect(settleComparison({ targets: ["gone"], from: "" }, analysis, true).targets).toEqual(["a"]);
  // Clearing every model stays empty unless the page is opening.
  expect(settleComparison({ targets: [], from: "" }, analysis, false).targets).toEqual([]);
  expect(settleComparison({ targets: [], from: "" }, analysis, true).targets).toEqual(["a"]);
});

afterEach(() => vi.unstubAllGlobals());
it("opens on the finished comparison once both of its results are prepared", async () => {
  const fetch = vi.fn(async () => Response.json(offers(["a", "b"], ["a"])));
  vi.stubGlobal("fetch", fetch);
  expect(openingComparison("repo=x", 1)).toEqual({ choice: { targets: [], from: "" }, settled: false });
  await analysisReports.load(analysisKey("repo=x", "current", { targets: [], from: "" }), 1, true);
  expect(openingComparison("repo=x", 1)).toEqual({ choice: { targets: ["b"], from: "" }, settled: false });
  await analysisReports.load(analysisKey("repo=x", "current", { targets: ["b"], from: "" }), 1, true);
  expect(openingComparison("repo=x", 1)).toEqual({ choice: { targets: ["b"], from: "" }, settled: true });
  expect(openingComparison("repo=y", 1).settled).toBe(false);
  const [url, init] = fetch.mock.calls[1] as unknown as [string, RequestInit];
  expect(url).toBe("/api/analysis?repo=x&whatIf=b");
  expect(new Headers(init.headers).get("X-RepoSpend-Priority")).toBe("background");
  // A page that joins a prepared request tells the server which one, without asking for the report again.
  fetch.mockClear();
  const prepared = analysisReports.load("/api/analysis?joined", 1, true);
  await Promise.all([prepared, analysisReports.load("/api/analysis?joined", 1), analysisReports.load("/api/analysis?joined", 1)]);
  const calls = fetch.mock.calls as unknown as Array<[string, RequestInit]>;
  expect(calls.map(([path, { method }]) => [path, method])).toEqual([["/api/analysis?joined", undefined], ["/api/reports/opened", "POST"]]);
  const [report, opened] = calls.map(([, { headers }]) => new Headers(headers).get("X-RepoSpend-Report"));
  expect(report).toMatch(/^[0-9a-f-]{36}$/);
  expect(opened).toBe(report);
});

it("compares each row with its own recorded cost, in the order picked", () => {
  const result = (targetModel: string, actualCostUsd: number, simulatedCostUsd: number, comparableRequests: number, excludedRequests: number) =>
    ({ targetModel, replayedModels: [], targetPriced: true, actualCostUsd, simulatedCostUsd, comparableRequests, comparableAggregates: 0, excludedRequests, excludedAggregates: 0, baselineCoverage: {}, targetCoverage: {}, rows: [], assumptions: [] });
  const analysis = { ...offers([], []), whatIf: result("gpt-6-luna", 10, 20, 4, 0), comparisons: [result("claude-opus-5-6", 4, 1, 3, 1), result("gemini-4-neon", 0, 2, 1, 3)] } as unknown as CostAnalysisResponse;
  const render = (current: boolean, failed = false) => renderToStaticMarkup(<Simulator analysis={analysis} offered={[]} current={current} failed={failed} choose={() => undefined} comparison={{ targets: ["gpt-6-luna", "claude-opus-5-6", "gemini-4-neon"], from: "" }} />);
  const html = render(true);
  const plain = html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
  expect(plain).toContain("|GPT-6 Luna|OpenAI|$10.00 USD|$20.00 USD|+$10.00 USD|100% higher|4 of 4 requests|");
  expect(plain).toContain("|Claude Opus 5.6|Anthropic|$4.00 USD|$1.00 USD|−$3.00 USD|75% lower|3 of 4 requests|1 left out|");
  // A $0 baseline has a difference but no percentage or bar.
  expect(plain).toContain("|$0.00 USD|$2.00 USD|+$2.00 USD|1 of 4 requests|");
  expect(html.match(/class="sim-bar"/g)).toHaveLength(2);
  // One scale: the recorded marker sits at the same place on every row.
  expect(html.match(/left:50%/g)).toHaveLength(2);
  expect(html).toContain("width:12.5%");
  expect(plain).toContain("These rows can cover different usage");
  // The marker is explained in text, not only on hover.
  expect(plain).toContain("The marker on each bar is the recorded cost.");
  // Results for other requests or rates never show under the new choice.
  expect(render(false)).toContain("Calculating…");
  expect(render(false)).not.toContain("$");
  expect(render(false, true)).toContain("Not calculated");
});

it("warns when a model's own rate gaps can change which requests a row covers", () => {
  const result = (targetModel: string, excludedRequests: number) => ({ targetModel, replayedModels: [], targetPriced: true, actualCostUsd: 4, simulatedCostUsd: 2, comparableRequests: 3, comparableAggregates: 0, excludedRequests, excludedAggregates: 0, baselineCoverage: { exact: 4, unknown: 1 }, targetCoverage: {}, rows: [], assumptions: [] });
  const render = (first: number, second: number) => renderToStaticMarkup(<Simulator offered={[]} current failed={false} choose={() => undefined} comparison={{ targets: ["a", "b"], from: "" }}
    analysis={{ ...offers([], []), whatIf: result("a", first), comparisons: [result("b", second)] } as unknown as CostAnalysisResponse} />);
  // Only the request unpriced as recorded is missing, from both rows alike.
  expect(render(1, 1)).not.toContain("can cover different usage");
  // Same counts and the same recorded subtotal can still be different requests.
  expect(render(2, 2)).toContain("can cover different usage");
});

it("shows aggregates beside the recorded requests, never as requests", () => {
  const result = (requests: number, aggregates: number, left = 0) => ({ targetModel: "gpt-6-luna", replayedModels: [], targetPriced: true, actualCostUsd: 4, simulatedCostUsd: 2, comparableRequests: requests, comparableAggregates: aggregates, excludedRequests: 0, excludedAggregates: left,
    baselineCoverage: { ...(requests && { exact: requests }), aggregates: { exact: aggregates, ...(left && { unknown: left }) } }, targetCoverage: {}, rows: [{ model: "gpt-6.2-sol", requests, aggregates: aggregates + left, totalTokens: 10, actualCostUsd: 4, simulatedCostUsd: 2, excludedRequests: 0, excludedAggregates: left }], assumptions: [] });
  const render = (whatIf: ReturnType<typeof result>) => {
    const comparison = { targets: ["gpt-6-luna"], from: "" };
    const analysis = { ...offers([], []), whatIf } as unknown as CostAnalysisResponse;
    return text(<><Simulator analysis={analysis} offered={[]} current failed={false} choose={() => undefined} comparison={comparison} /><SimulationDetail result={whatIf} /></>);
  };
  const mixed = render(result(5, 2));
  expect(mixed).toContain("|5 of 5 requests + 2 of 2 aggregates|");
  expect(mixed).toContain("recorded 5 exact · aggregates: 2 exact");
  expect(mixed).toContain("|Requests|Aggregates|Tokens|");
  expect(mixed).toContain("|GPT-6.2 Sol|5|2|10|$4.00 USD|$2.00 USD|");
  expect(mixed).not.toContain("7");
  // Usage without any recorded request still compares, and names no request.
  const pure = render(result(0, 2, 1));
  expect(pure).toContain("|$4.00 USD|$2.00 USD|−$2.00 USD|50% lower|2 of 3 aggregates|1 aggregate left out|");
  expect(pure).toContain("|GPT-6.2 Sol|0|3| (1 left out)|10|$4.00 USD|");
  expect(pure).not.toMatch(/\d requests?\b/);

  const none = { models: 0, requests: 0, aggregates: 0, totalTokens: 0 };
  const row = { model: "gpt-6.2-sol", billing: "direct" as const, status: "mixed" as const, pricedAs: undefined, requestCount: 5, aggregateCount: 2, unpricedRequests: 0, unpricedAggregates: 1, totalTokens: 10, knownCostUsd: 4 };
  const coverage = text(<CoveragePanel coverage={{ rows: [row], pricedTokenShare: 1, byStatus: { exact: { ...none, requests: 5, aggregates: 1, totalTokens: 10 }, inherited: none, override: none, partial: none, free: none, unknown: { ...none, aggregates: 1 } } }} />);
  expect(coverage).toContain("5 requests + 1 aggregate · ");
  expect(coverage).toContain("|1 aggregate · ");
  expect(coverage).toContain("|5|2|Known $4.00 USD|1 aggregate unpriced|");
});

it("settles the opening comparison for usage recorded only as aggregates", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(offers(["b"], ["a"], 0, 1))));
  for (const targets of [[], ["b"]]) await analysisReports.load(analysisKey("repo=aggregates", "current", { targets, from: "" }), 1, true);
  expect(openingComparison("repo=aggregates", 1)).toEqual({ choice: { targets: ["b"], from: "" }, settled: true });
});

it("treats an unreadable RTK history as a failed refresh and keeps the last report", async () => {
  let body: unknown = { total: { eligible: 7 } };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
  await rtkReports.load(rtkKey("q"), 1);
  body = { status: "unreadable" };
  await expect(rtkReports.load(rtkKey("q"), 1)).rejects.toThrow(rtkUnreadable);
  expect(rtkReports.read(rtkKey("q"), 1)?.data).toEqual({ total: { eligible: 7 } });
  // No history is a real answer.
  body = { status: "missing" };
  await expect(rtkReports.load(rtkKey("q"), 1)).resolves.toEqual(body);
});

it("keeps the picked models and the model list while there is no result", () => {
  const html = renderToStaticMarkup(<Simulator analysis={undefined} offered={["claude-opus-5-6"]} current={false} failed={false} choose={() => undefined} comparison={{ targets: ["gpt-6-luna"], from: "claude-sonnet-5-5" }} />);
  expect(html).toContain("GPT-6 Luna");
  expect(html).toContain("Calculating…");
  expect(html).toContain('value="Claude Sonnet 5.5"');
  expect(html).not.toContain("$");
  // Recorded models belong to a result, so only that picker waits.
  expect(html.match(/disabled=""/g)).toHaveLength(1);
});
