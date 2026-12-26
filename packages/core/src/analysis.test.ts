import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { NormalizedUsage, PricingRequest } from "@repospend/types";
import { buildCostAnalysis, buildDashboardSnapshot, calculateRequestCosts, defaultPricing, latestModels, filterUsage, scanCopilot, sessionAnalysisItems } from "./index.js";

const now = new Date("2026-12-12T00:00:00.000Z");

describe("cost analysis", () => {
  it("keeps task costs independent when transcripts share an upstream ID", () => {
    const sessions = [125_000, 250_000, 10].map((inputTokens, index) =>
      usage({ id: "same", sourcePath: `/tmp/${index}`, pricingRequests: [request({ inputTokens, requestInputTokens: inputTokens, model: index === 2 ? "no-card" : "gpt-6.3-astra" })] }));
    const analysis = buildCostAnalysis({ sessions, pricing: defaultPricing, now });
    expect(analysis.tasks.top.map((row) => row.costUsd)).toEqual([2, 1]);
    expect(analysis.tasks.meanCostUsd).toBe(1.5);
    expect(analysis.tasks.unpricedTaskCount).toBe(1);
    expect(analysis.granularity.request.sessions).toBe(3);
  });

  it("prices request-level usage and reconciles with the pricing engine", () => {
    const requests = [
      request({ inputTokens: 200_000, cachedInputTokens: 100_000, outputTokens: 10_000, requestInputTokens: 200_000 }),
      request({ inputTokens: 300_000, outputTokens: 1_000, requestInputTokens: 300_000 }),
    ];
    const analysis = buildCostAnalysis({ sessions: [usage({ pricingRequests: requests })], pricing: defaultPricing, now });

    // 1.24 short context + 4.86 at the >272K whole-request tier.
    expect(analysis.totals.knownCostUsd).toBeCloseTo(6.1, 6);
    expect(analysis.totals.knownCostUsd).toBeCloseTo(calculateRequestCosts(requests, defaultPricing).costUsd ?? Number.NaN, 6);
    expect(analysis.granularity.request).toEqual({ sessions: 1, totalTokens: 511_000 });
    expect(analysis.cache.totals.readSavingsUsd).toBeCloseTo(0.76, 6);
    expect(analysis.cache.totals.hitRate).toBeCloseTo(100_000 / 500_000, 6);
  });

  it("falls back to model slices, then whole sessions, and never prices zero-token sessions", () => {
    const sliced = usage({ id: "sliced", modelUsage: [slice("gpt-6.2-astra", 1_000), slice("gpt-5.4", 2_000)] });
    const whole = usage({ id: "whole" });
    const empty = usage({ id: "empty", sourceClient: "claude", inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0, totalTokens: 0, estimatedCostUsd: undefined });
    expect(sessionAnalysisItems(sliced).map((item) => item.granularity)).toEqual(["model_slice", "model_slice"]);
    expect(sessionAnalysisItems(whole).map((item) => item.granularity)).toEqual(["session"]);
    expect(sessionAnalysisItems(empty)).toEqual([]);

    const analysis = buildCostAnalysis({ sessions: [sliced, whole, empty], pricing: defaultPricing, now });
    expect(analysis.granularity.model_slice.sessions).toBe(1);
    expect(analysis.granularity.session.sessions).toBe(1);
    expect(analysis.tasks.taskCount).toBe(3);
    expect(analysis.tasks.unpricedTaskCount).toBe(1);
  });

  it("replays real requests on a target model, keeping whole-request size for context tiers", () => {
    const original = request({ model: "gpt-5.4", inputTokens: 300_000, outputTokens: 1_000, requestInputTokens: 300_000 });
    const other = request({ model: "claude-opus-4-8", inputTokens: 10_000, outputTokens: 1_000, requestInputTokens: 10_000 });
    const analysis = buildCostAnalysis({
      sessions: [usage({ pricingRequests: [original, other] })],
      pricing: defaultPricing,
      whatIf: { targetModel: "gpt-6.2-astra", compare:["gpt-6.2-astra","missing-model","gpt-5.4","gpt-5.4","gpt-6.3-astra","gpt-5-mini"], replayModels: ["gpt-5.4"] },
      now,
    });

    expect(analysis.whatIf?.rows.map((row) => row.model)).toEqual(["gpt-5.4"]);
    expect(analysis.whatIf?.simulatedCostUsd).toBeCloseTo(4.86, 6);
    expect(analysis.whatIf?.actualCostUsd).toBeCloseTo(calculateRequestCosts([original], defaultPricing).costUsd ?? Number.NaN, 6);
    expect(analysis.whatIf?.targetPriced).toBe(true);
    expect(analysis.comparisons?.map(r=>r.targetModel)).toEqual(["gpt-5.4","gpt-6.3-astra"]);
    expect(analysis.comparisons?.every(r=>r.actualCostUsd===analysis.whatIf?.actualCostUsd)).toBe(true);
    expect(analysis.whatIfModels).toContain("gpt-6.2-astra");
    expect(analysis.whatIfModels).not.toContain("gpt-6.2-astra-long-context");
  });

  it("recommends the latest models and the user's own cards, never older bundled ones", () => {
    const rate = { inputPerMillion: 1, outputPerMillion: 2 };
    const { recommendedModels } = buildCostAnalysis({ sessions: [usage()], pricing: { ...defaultPricing, "my-model": rate, "gpt-5.4": rate }, now });
    expect(recommendedModels.slice(0, latestModels.length)).toEqual(latestModels);
    expect(recommendedModels.slice(latestModels.length)).toEqual(["gpt-5.4", "my-model"]);
  });

  it("ignores what-if targets that are not rate cards", () => {
    const analysis = buildCostAnalysis({ sessions: [usage()], pricing: defaultPricing, whatIf: { targetModel: "../../etc/passwd" }, now });
    expect(analysis.whatIf).toBeUndefined();
  });

  it("reports pricing coverage, overrides, and unknown cache-write durations without inventing costs", () => {
    const pricing = { ...defaultPricing, "gpt-6.2-astra": { ...defaultPricing["gpt-6.2-astra"], inputPerMillion: 9, outputPerMillion: 40 } };
    const analysis = buildCostAnalysis({
      sessions: [usage({ pricingRequests: [
        request({ inputTokens: 5_000, cacheCreationInputTokens: 1_000, requestInputTokens: 5_000 }),
        request({ model: "mystery-model-x", inputTokens: 5_000, requestInputTokens: 5_000 }),
      ] })],
      pricing,
      now,
    });

    expect(analysis.coverage.rows.find((row) => row.model === "gpt-6.2-astra")?.status).toBe("override");
    expect(analysis.coverage.rows.find((row) => row.model === "mystery-model-x")?.status).toBe("unknown");
    expect(analysis.coverage.byStatus.unknown.requests).toBe(1);
    expect(analysis.totals.unpricedRequests).toBe(1);
    expect(analysis.cache.totals.unknownDurationWriteTokens).toBe(1_000);
    // One priced and one unpriced request: listed with its subtotal, left out of the averages.
    expect(analysis.tasks).toMatchObject({ pricedTaskCount: 0, partialTaskCount: 1, unpricedTaskCount: 0, medianCostUsd: undefined, meanCostUsd: undefined });
    expect(analysis.tasks.top[0]).toMatchObject({ costUsd: analysis.totals.knownCostUsd, unpricedRequests: 1 });
  });

  it("splits weekly change by request time and attributes the delta to models, repos, and sources", () => {
    const session = usage({
      startedAt: "2026-12-01T10:00:00.000Z",
      pricingRequests: [
        request({ timestamp: "2026-12-01T10:00:00.000Z", inputTokens: 100_000, requestInputTokens: 100_000 }),
        request({ timestamp: "2026-12-10T10:00:00.000Z", inputTokens: 300_000, requestInputTokens: 100_000 }),
        request({ timestamp: undefined, model: "mystery-model-x", inputTokens: 1, requestInputTokens: 1 }),
      ],
    });
    const analysis = buildCostAnalysis({ sessions: [session], pricing: defaultPricing, weekEndMs: now.getTime(), now });

    expect(analysis.weekly.previous.knownCostUsd).toBeCloseTo(0.8, 6);
    // The undated request falls back to the session start (previous week) and stays unpriced rather than guessed.
    expect(analysis.weekly.previous).toMatchObject({ pricedRequests: 1, unpricedRequests: 1, sessionCount: 1, inputTokens: 100001 });
    expect(analysis.weekly.current).toMatchObject({ sessionCount: 1, inputTokens: 300000, cachedInputTokens: 0 });
    expect(analysis.weekly.current).not.toHaveProperty("sessions");
    expect(analysis.weekly.current.knownCostUsd).toBeCloseTo(2.4, 6);
    expect(analysis.weekly.byModel[0]).toMatchObject({ id: "gpt-6.2-astra", deltaUsd: 1.6, currentCoverage: { exact: 1 }, previousCoverage: { exact: 1 } });
    // Last week has a request without a rate, so its totals and repo have subtotals but no change.
    expect(analysis.weekly.previous.coverage).toEqual({ exact: 1, unknown: 1 });
    expect(analysis.weekly.deltaUsd).toBeUndefined();
    expect(analysis.weekly.byRepo[0]).toMatchObject({ currentCostUsd: 2.4, previousCostUsd: 0.8, deltaUsd: undefined, previousCoverage: { exact: 1, unknown: 1 } });
  });

  it("compares complete weeks, reports inherited rates and keeps incomplete drivers in view", () => {
    const day = (date: string, overrides: Partial<PricingRequest>) => request({ timestamp: `${date}T10:00:00.000Z`, inputTokens: 100_000, requestInputTokens: 100_000, ...overrides });
    const inherited = buildCostAnalysis({ sessions: [usage({ pricingRequests: [day("2026-12-01", {}), day("2026-12-10", { model: "gpt-6.9-astra" })] })], pricing: defaultPricing, weekEndMs: now.getTime(), now }).weekly;
    expect(inherited).toMatchObject({ deltaUsd: 0, current: { coverage: { inherited: 1 } }, previous: { coverage: { exact: 1 } } });
    // A driver absent from one week really cost $0 there, so its change is comparable.
    expect(inherited.byModel.map((row) => [row.id, row.deltaUsd])).toEqual(expect.arrayContaining([["gpt-6.2-astra", -0.8], ["gpt-6.9-astra", 0.8]]));

    const repos = Array.from({ length: 10 }, (_value, index) => usage({ id: `r${index}`, repoRoot: `/r${index}`, pricingRequests: [day("2026-12-10", index === 9 ? { model: "mystery-model-x" } : { inputTokens: 1_000 * (index + 1) })] }));
    const rows = buildCostAnalysis({ sessions: repos, pricing: defaultPricing, weekEndMs: now.getTime(), now }).weekly.byRepo;
    expect(rows).toHaveLength(8);
    expect(rows.at(-1)).toMatchObject({ id: "/r9", deltaUsd: undefined, currentCoverage: { unknown: 1 } });
  });

  it("reports baseline and target coverage and maps cache lifetimes the target does not publish", () => {
    const write = (ttl: "5m" | "1h" | "30m" | "12h", model: string) => request({ model, inputTokens: 100_000, requestInputTokens: 100_000, cacheCreationInputTokens: 100_000, [`cacheCreationInputTokens${ttl}`]: 100_000 });
    const run = (requests: PricingRequest[], targetModel: string) => buildCostAnalysis({ sessions: [usage({ pricingRequests: requests })], pricing: defaultPricing, whatIf: { targetModel }, now }).whatIf!;

    // Claude 5m and 1h writes on Astra: the 30m and 12h rates are the shortest that last at least as long.
    const toAstra = run([write("5m", "claude-opus-5-6"), write("1h", "claude-opus-5-6"), request({ model: "mystery-model-x", inputTokens: 10, requestInputTokens: 10 })], "gpt-6.3-astra");
    expect(toAstra).toMatchObject({ actualCostUsd: 1.3, simulatedCostUsd: 3, comparableRequests: 2, excludedRequests: 1, baselineCoverage: { exact: 2, unknown: 1 }, targetCoverage: { exact: 3 } });
    expect(toAstra.assumptions).toEqual(["same_token_counts", "cache_ttl:5m:30m", "cache_ttl:1h:12h"]);
    // OpenAI 30m and 12h writes on Opus: 1h covers 30m; nothing covers 12h, so the longest published rate is used.
    const toOpus = run([write("30m", "gpt-6.3-astra"), write("12h", "gpt-6.3-astra")], "claude-opus-5-6");
    expect(toOpus.simulatedCostUsd).toBeCloseTo(1.6, 6);
    expect(toOpus.assumptions).toEqual(["same_token_counts", "cache_ttl:30m:1h", "cache_ttl:12h:1h"]);
    // No write rate, no lifetime split, unrecorded lifetime and no read rate are all stated.
    expect(run([write("1h", "claude-opus-5-6")], "gpt-5.5").assumptions).toContain("cache_writes_at_input_rate");
    expect(run([write("5m", "claude-opus-5-6")], "gpt-5.6-sol-copilot").assumptions).toContain("cache_ttl:5m:unspecified");
    expect(run([request({ inputTokens: 10_000, requestInputTokens: 10_000, cachedInputTokens: 5_000, cacheCreationInputTokens: 1_000 })], "claude-opus-5-6").assumptions).toContain("cache_ttl:unrecorded:default");
    expect(run([request({ inputTokens: 10_000, requestInputTokens: 10_000, cachedInputTokens: 5_000 })], "gpt-5.5-pro").assumptions).toContain("cache_reads_at_input_rate");
    // Same provider: lifetimes match, so there is nothing to explain.
    expect(run([write("1h", "claude-opus-5-6")], "claude-sonnet-5-6").assumptions).toEqual(["same_token_counts"]);
  });

  it("keeps unpriced requests next to commit and cache subtotals", () => {
    const at = (ms: number, overrides: Partial<PricingRequest>) => request({ timestamp: new Date(Date.parse("2026-12-10T10:00:00.000Z") + ms).toISOString(), inputTokens: 100_000, requestInputTokens: 100_000, ...overrides });
    const session = usage({ repoRoot: "/r", pricingRequests: [at(0, {}), at(1_000, { model: "mystery-model-x", cachedInputTokens: 50_000 }), at(7_200_000, { model: "mystery-model-x" })] });
    const commits = { byRepo: new Map([["/r", [{ sha: "a".repeat(40), committedAtMs: Date.parse("2026-12-10T11:00:00.000Z"), subject: "first" }]]]), reposConsidered: 1, reposSkipped: 0 };
    const analysis = buildCostAnalysis({ sessions: [session], pricing: defaultPricing, commits, now });
    expect(analysis.commits).toMatchObject({ matchedCostUsd: 0.8, matchedUnpricedRequests: 1, unmatchedCostUsd: 0, unmatchedRequests: 1, unmatchedUnpricedRequests: 1, medianCostPerCommitUsd: undefined });
    expect(analysis.commits.rows[0]).toMatchObject({ knownCostUsd: 0.8, requests: 2, unpricedRequests: 1 });
    expect(analysis.cache.byModel.find((row) => row.id === "mystery-model-x")).toMatchObject({ pricedRequests: 0, unpricedRequests: 1 });
  });

  it("counts dated transcripts without usage separately from unpriced requests", () => {
    const missing = usage({ sourceClient: "claude", totalTokens: 0, inputTokens: 0, outputTokens: 0,
      cachedInputTokens: 0, reasoningTokens: 0, estimatedCostUsd: undefined });
    const current = usage({ pricingRequests: [request({ inputTokens: 125, cachedInputTokens: 10 })] });
    const weekly = buildCostAnalysis({ sessions: [], weeklySessions: [
      missing, current, { ...missing, startedAt: "2026-12-05T00:00:00.000Z" },
      { ...missing, startedAt: undefined }, { ...missing, startedAt: "2026-11-28T00:00:00.000Z" },
    ], pricing: defaultPricing, now }).weekly;
    expect(weekly.current).toMatchObject({sessionCount: 2, missingUsageSessions: 1, pricedRequests: 1, totalTokens: 125, cachedInputTokens: 10});
    expect(weekly.previous).toMatchObject({sessionCount: 1, missingUsageSessions: 1, pricedRequests: 0, unpricedRequests: 0});
    expect(weekly.byRepo).toHaveLength(1);
  });

  it("counts sessions with only local commands in their week without calling their usage missing or priced", () => {
    const local = usage({ sourceClient: "claude", totalTokens: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, reasoningTokens: 0, estimatedCostUsd: 0, warnings: ["claude_local_commands_only"] });
    const priced = usage({ pricingRequests: [request({ inputTokens: 125 })] });
    const before = usage({ startedAt: "2026-12-05T00:00:00.000Z", pricingRequests: [request({ inputTokens: 100, timestamp: "2026-12-05T00:00:00.000Z" })] });
    const run = (...extra: NormalizedUsage[]) => buildCostAnalysis({ sessions: [priced, before, ...extra], pricing: defaultPricing, now }).weekly;
    const plain = run();
    const weekly = run(local, { ...local }, { ...local, startedAt: "2026-12-05T00:00:00.000Z" }, { ...local, startedAt: undefined }, { ...local, startedAt: "2026-11-28T00:00:00.000Z" });
    expect(weekly).toEqual({ ...plain, current: { ...plain.current, sessionCount: 3 }, previous: { ...plain.previous, sessionCount: 2 } });
    expect(weekly.current.missingUsageSessions).toBe(0);
    expect(weekly.deltaUsd).toBeDefined();
  });

  it("keeps token-only sessions as unpriced usage in both weeks", () => {
    const tokenOnly = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0, reasoningOutputTokens: 0, estimatedCostUsd: undefined };
    const priced = (day: string) => usage({ startedAt: day, pricingRequests: [request({ timestamp: day, inputTokens: 100_000, requestInputTokens: 100_000 })] });
    const thisWeek = "2026-12-10T10:00:00.000Z", lastWeek = "2026-12-03T10:00:00.000Z";
    const run = (...extra: NormalizedUsage[]) => buildCostAnalysis({ sessions: [priced(thisWeek), priced(lastWeek), ...extra], pricing: defaultPricing, whatIf: { targetModel: "gpt-5.4" }, now });
    expect(run().weekly.deltaUsd).toBe(0);

    const both = run(usage({ ...tokenOnly, startedAt: thisWeek, totalTokens: 5_000 }), usage({ ...tokenOnly, startedAt: lastWeek, totalTokens: 7_000 }));
    expect(both.weekly.current).toMatchObject({ totalTokens: 105_000, pricedRequests: 1, unpricedRequests: 0, unpricedAggregates: 1, missingUsageSessions: 0, sessionCount: 2, coverage: { exact: 1, aggregates: { unknown: 1 } } });
    expect(both.weekly.previous).toMatchObject({ totalTokens: 107_000, pricedRequests: 1, unpricedRequests: 0, unpricedAggregates: 1, missingUsageSessions: 0, sessionCount: 2 });
    for (const week of ["2026-12-10T10:00:00.000Z", "2026-12-03T10:00:00.000Z"]) {
      const { weekly } = run(usage({ ...tokenOnly, startedAt: week, totalTokens: 5_000 }));
      expect([weekly, ...weekly.byRepo, ...weekly.byModel, ...weekly.bySource].map((row) => row.deltaUsd)).toEqual([undefined, undefined, undefined, undefined]);
    }
    expect(both.totals).toMatchObject({ totalTokens: 212_000, knownCostUsd: 1.6, unpricedRequests: 0, unpricedAggregates: 2 });
    expect(both.tasks).toMatchObject({ pricedTaskCount: 2, unpricedTaskCount: 2 });
    // Usage without a split is neither simulated nor read as a 0% cache hit rate, and adds no pricing assumptions.
    expect(both.whatIf).toMatchObject({ comparableRequests: 2, excludedRequests: 0, excludedAggregates: 2, assumptions: ["same_token_counts"] });
    expect(both.historical.undatedRequests).toBe(0);
    expect(both.cache.totals).toMatchObject({ pricedRequests: 2, unpricedRequests: 0 });
  });

  it("counts recorded requests apart from aggregates in every result and keeps the costs", () => {
    const at = "2026-12-10T10:00:00.000Z";
    const recorded = usage({ id: "recorded", repoRoot: "/r", pricingRequests: Array.from({ length: 5 }, () => request({ timestamp: at, inputTokens: 100_000, requestInputTokens: 100_000 })) });
    const share = (model: string) => request({ model, timestamp: undefined, inputTokens: 100_000, requestInputTokens: 100_000, aggregate: true });
    const shares = usage({ id: "shares", repoRoot: "/r", startedAt: at, pricingRequests: [share("gpt-6.2-astra"), share("no-card")] });
    const commits = { byRepo: new Map([["/r", [{ sha: "a".repeat(40), committedAtMs: Date.parse("2026-12-10T11:00:00.000Z"), subject: "first" }]]]), reposConsidered: 1, reposSkipped: 0 };
    const run = (sessions: NormalizedUsage[]) => buildCostAnalysis({ sessions, pricing: defaultPricing, whatIf: { targetModel: "gpt-6.3-astra" }, commits, now });

    const mixed = run([recorded, shares]);
    const known = 4.8;
    expect(mixed.totals).toMatchObject({ knownCostUsd: known, pricedRequests: 5, pricedAggregates: 1, unpricedRequests: 0, unpricedAggregates: 1 });
    expect(mixed.whatIf).toMatchObject({ actualCostUsd: known, comparableRequests: 5, comparableAggregates: 1, excludedRequests: 0, excludedAggregates: 1, baselineCoverage: { exact: 5, aggregates: { exact: 1, unknown: 1 } } });
    expect(mixed.whatIf?.rows).toMatchObject([{ model: "gpt-6.2-astra", requests: 5, aggregates: 1, excludedAggregates: 0 }, { model: "no-card", requests: 0, aggregates: 1, excludedAggregates: 1 }]);
    expect(mixed.coverage.rows).toMatchObject([{ requestCount: 5, aggregateCount: 1, unpricedAggregates: 0 }, { requestCount: 0, aggregateCount: 1, unpricedRequests: 0, unpricedAggregates: 1 }]);
    expect(mixed.coverage.byStatus.exact).toMatchObject({ requests: 5, aggregates: 1 });
    expect(mixed.coverage.pricedTokenShare).toBeCloseTo(6 / 7, 6);
    expect(mixed.historical).toMatchObject({ comparableRequests: 5, comparableAggregates: 1, undatedRequests: 0, undatedAggregates: 1 });
    expect(mixed.cache.totals).toMatchObject({ pricedRequests: 5, pricedAggregates: 1 });
    expect(mixed.weekly.current).toMatchObject({ knownCostUsd: known, pricedRequests: 5, pricedAggregates: 1, unpricedAggregates: 1 });
    expect(mixed.tasks).toMatchObject({ pricedTaskCount: 1, partialTaskCount: 1 });
    expect(mixed.commits).toMatchObject({ matchedCostUsd: known, matchedRequests: 5, matchedAggregates: 2, matchedUnpricedRequests: 0, matchedUnpricedAggregates: 1, medianCostPerCommitUsd: undefined });
    expect(mixed.commits.rows[0]).toMatchObject({ knownCostUsd: known, requests: 5, aggregates: 2, unpricedAggregates: 1, totalTokens: 700_000, sessionCount: 2 });

    // Usage with no recorded request at all is still priced, simulated and compared by week.
    const week = (startedAt: string) => usage({ id: startedAt, repoRoot: "/r", startedAt, inputTokens: 100_000, totalTokens: 100_000 });
    const pure = run([week(at), week("2026-12-03T10:00:00.000Z")]);
    expect(pure.totals).toMatchObject({ pricedRequests: 0, pricedAggregates: 2, unpricedAggregates: 0 });
    expect(pure.totals.knownCostUsd).toBeGreaterThan(0);
    expect(pure.whatIf).toMatchObject({ comparableRequests: 0, comparableAggregates: 2, actualCostUsd: pure.totals.knownCostUsd });
    expect(pure.whatIf!.simulatedCostUsd).toBeGreaterThan(0);
    expect(pure.weekly.deltaUsd).toBe(0);
    expect(pure.weekly.byModel[0]?.deltaUsd).toBe(0);
    expect(pure.commits).toMatchObject({ commitsWithSpend: 1, matchedRequests: 0, matchedAggregates: 1 });
  });

  it("withholds driver changes when a week has sessions missing usage", () => {
    const at = (day: string, overrides: Partial<NormalizedUsage> = {}) => usage({ startedAt: day, pricingRequests: [request({ timestamp: day, inputTokens: 100_000, requestInputTokens: 100_000 })], ...overrides });
    const empty = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0, totalTokens: 0, estimatedCostUsd: undefined, pricingRequests: undefined };
    const thisWeek = "2026-12-10T10:00:00.000Z", lastWeek = "2026-12-03T10:00:00.000Z";
    const other = { repoRoot: "/other", repoName: "other", sourceClient: "claude" as const, pricingRequests: [request({ model: "claude-opus-5-6", timestamp: lastWeek, inputTokens: 100_000, requestInputTokens: 100_000 })] };
    const weekly = (missing: Partial<NormalizedUsage>) => buildCostAnalysis({ sessions: [at(lastWeek), at(lastWeek, other), at(thisWeek, { ...empty, ...missing })], pricing: defaultPricing, now }).weekly;
    const deltas = (rows: Array<{ id: string; deltaUsd: number | undefined }>) => Object.fromEntries(rows.map((row) => [row.id, row.deltaUsd]));

    const known = weekly({});
    expect(deltas(known.byRepo)).toEqual({ "/tmp/repo": undefined, "/other": -0.4 });
    expect(deltas(known.bySource)).toEqual({ codex: undefined, claude: -0.4 });
    expect(deltas(known.byModel)).toEqual({ "gpt-6.2-astra": undefined, "claude-opus-5-6": -0.4 });
    expect(known.byRepo.find((row) => row.id === "/tmp/repo")).toMatchObject({ currentMissingUsageSessions: 1, previousMissingUsageSessions: 0, previousCostUsd: 0.8 });
    // Without a recorded model only the repo and source are affected; a repo with no recorded usage adds no row.
    expect(deltas(weekly({ model: undefined }).byModel)).toEqual({ "gpt-6.2-astra": -0.8, "claude-opus-5-6": -0.4 });
    expect(weekly({ repoRoot: "/new" }).byRepo.map((row) => row.id).sort()).toEqual(["/other", "/tmp/repo"]);
  });

  it("keeps a free request's known zero beside an unpriced request in the same commit", () => {
    const pickle = (provider: string) => request({ model: "big-pickle", sourceClient: "opencode", provider, inputTokens: 1_000 });
    const commits = { byRepo: new Map([["/r", [{ sha: "a".repeat(40), committedAtMs: Date.parse("2026-12-10T11:00:00.000Z"), subject: "first" }]]]), reposConsidered: 1, reposSkipped: 0 };
    const analysis = buildCostAnalysis({ sessions: [usage({ repoRoot: "/r", sourceClient: "opencode", pricingRequests: [pickle("opencode"), pickle("openrouter")] })], pricing: defaultPricing, commits, now });
    expect(analysis.commits).toMatchObject({ matchedCostUsd: 0, matchedRequests: 2, matchedUnpricedRequests: 1 });
    expect(analysis.commits.rows[0]).toMatchObject({ knownCostUsd: 0, requests: 2, unpricedRequests: 1 });
    expect(analysis.coverage.rows[0]).toMatchObject({ status: "mixed", knownCostUsd: 0, unpricedRequests: 1 });
  });

  it("counts matched requests when a commit's usage is entirely unpriced", () => {
    const commits = { byRepo: new Map([["/r", [{ sha: "a".repeat(40), committedAtMs: Date.parse("2026-12-10T11:00:00.000Z"), subject: "first" }]]]), reposConsidered: 1, reposSkipped: 0 };
    const analysis = buildCostAnalysis({ sessions: [usage({ repoRoot: "/r", pricingRequests: [request({ totalTokens: 500 }), request({ model: "mystery-model-x", inputTokens: 100 })] })], pricing: defaultPricing, commits, now });
    expect(analysis.commits).toMatchObject({ matchedRequests: 2, matchedUnpricedRequests: 2, unmatchedRequests: 0, commitsWithSpend: 0, rows: [] });
  });

  it("attributes spend to the next commit within the window and keeps the rest unmatched", () => {
    const start = Date.parse("2026-12-10T10:00:00.000Z");
    const session = usage({
      repoRoot: "/r",
      pricingRequests: [
        request({ timestamp: new Date(start).toISOString(), inputTokens: 100_000, requestInputTokens: 100_000 }),
        request({ timestamp: new Date(start + 2 * 3_600_000).toISOString(), inputTokens: 100_000, requestInputTokens: 100_000 }),
      ],
    });
    const commits = { byRepo: new Map([["/r", [
      { sha: "b".repeat(40), committedAtMs: start + 30 * 3_600_000, subject: "late" },
      { sha: "a".repeat(40), committedAtMs: start + 3_600_000, subject: "first" },
    ]]]), reposConsidered: 1, reposSkipped: 0 };
    const analysis = buildCostAnalysis({ sessions: [session], pricing: defaultPricing, commits, now });

    expect(analysis.commits.status).toBe("ok");
    expect(analysis.commits.rows).toHaveLength(1);
    expect(analysis.commits.rows[0]).toMatchObject({ sha: "aaaaaaaaaaaa", subject: "first", requests: 1, sessionCount: 1 });
    expect(analysis.commits.matchedCostUsd).toBeCloseTo(0.8, 6);
    expect(analysis.commits.unmatchedCostUsd).toBeCloseTo(0.8, 6);
    expect(analysis.commits.unmatchedRequests).toBe(1);
    expect(analysis.commits.commitCount).toBe(2);

    const withoutGit = buildCostAnalysis({ sessions: [session], pricing: defaultPricing, now });
    expect(withoutGit.commits.status).toBe("unavailable");
    expect(withoutGit.commits.unmatchedRequests).toBe(2);
  });

  it("compares current and historical repricing and switches the view's costs in historical mode", () => {
    const requests = [request({ timestamp: "2026-06-01T00:00:00.000Z", model: "gpt-5.6-sol", inputTokens: 100_000, outputTokens: 10_000, requestInputTokens: 100_000 })];
    const session = usage({ pricingRequests: requests });
    const current = buildCostAnalysis({ sessions: [session], pricing: defaultPricing, now });
    const historical = buildCostAnalysis({ sessions: [session], pricing: defaultPricing, pricingMode: "historical", now });
    const engineHistorical = calculateRequestCosts(requests, defaultPricing, { historical: true }).costUsd;

    expect(current.historical.historicalCostUsd).toBeCloseTo(engineHistorical ?? Number.NaN, 6);
    expect(historical.pricingMode).toBe("historical");
    expect(historical.totals.knownCostUsd).toBeCloseTo(engineHistorical ?? Number.NaN, 6);
    expect(current.totals.knownCostUsd).toBeCloseTo(current.historical.currentCostUsd, 6);
  });
});

describe("pricing requests outside the analysis", () => {
  it("are projected by the model filter and stripped from dashboard snapshots", () => {
    const session = usage({
      modelUsage: [slice("gpt-6.2-astra", 10), slice("gpt-5.4", 20)],
      pricingRequests: [request({ inputTokens: 10 }), request({ model: "gpt-5.4", inputTokens: 20 })],
    });
    expect(filterUsage([session], { model: ["gpt-5.4"] })[0]?.pricingRequests?.map((entry) => entry.model)).toEqual(["gpt-5.4"]);
    const snapshot = buildDashboardSnapshot({ sources: [], sourceStats: [], sessions: [session] });
    expect(snapshot.sessions[0]).not.toHaveProperty("pricingRequests");
    expect(snapshot.repos[0]?.sessions[0]).not.toHaveProperty("pricingRequests");
  });
});

describe("review regressions", () => {
  it("keeps a Copilot partial token breakdown unpriced end to end", () => {
    const copilotHome = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-analysis-copilot-"));
    try {
      const sessionDir = path.join(copilotHome, "session-state", "session-state-a");
      fs.mkdirSync(sessionDir, { recursive: true });
      fs.writeFileSync(path.join(sessionDir, "workspace.yaml"), "cwd: /tmp/copilot-cli-workspace\n");
      fs.writeFileSync(path.join(sessionDir, "events.jsonl"), [
        JSON.stringify({ type: "session.start", data: { sessionId: "session-state-a", startTime: "2026-05-24T17:52:43.304Z", context: { cwd: "/tmp/copilot-cli-workspace" } }, timestamp: "2026-05-24T17:52:43.304Z" }),
        JSON.stringify({ type: "session.model_change", data: { newModel: "gpt-5-mini" }, timestamp: "2026-05-24T17:52:44.008Z" }),
        JSON.stringify({ type: "assistant.message", data: { outputTokens: 520, content: "Done." }, timestamp: "2026-05-24T17:52:53.137Z" }),
      ].join("\n"));
      const pricing = { "gpt-5-mini": { inputPerMillion: 1, outputPerMillion: 10 } };
      const { sessions } = scanCopilot({ copilotHome, pricing });
      expect(sessions[0]?.estimatedCostUsd).toBeUndefined();

      const analysis = buildCostAnalysis({ sessions, pricing, whatIf: { targetModel: "gpt-5-mini" }, commits: { byRepo: new Map([[sessions[0]?.repoRoot ?? "", [{ sha: "c".repeat(40), committedAtMs: Date.parse("2026-05-24T18:00:00Z"), subject: "x" }]]]), reposConsidered: 1, reposSkipped: 0 }, now });
      expect(analysis.totals).toMatchObject({ knownCostUsd: 0, pricedRequests: 0, unpricedRequests: 0, unpricedAggregates: 1 });
      expect(analysis.whatIf).toMatchObject({ comparableRequests: 0, excludedRequests: 0, excludedAggregates: 1 });
      expect(analysis.coverage.rows[0]).toMatchObject({ status: "unknown", unpricedRequests: 0, unpricedAggregates: 1 });
      expect(analysis.tasks.unpricedTaskCount).toBe(1);
      // #11: a commit whose attributed requests are all unpriced is not "spend".
      expect(analysis.commits).toMatchObject({ commitsWithSpend: 0, medianCostPerCommitUsd: undefined, rows: [] });
    } finally {
      fs.rmSync(copilotHome, { recursive: true, force: true });
    }
  });

  it("prices genuinely undated requests at current rates in historical mode instead of borrowing the session date", () => {
    const argon = { model: "gemini-4-argon", inputTokens: 100_000, outputTokens: 10_000, requestInputTokens: 100_000 };
    const session = usage({ startedAt: "2026-11-15T10:00:00.000Z", pricingRequests: [request({ ...argon, timestamp: undefined }), request({ ...argon, timestamp: "2026-11-15T10:05:00.000Z" })] });
    const analysis = buildCostAnalysis({ sessions: [session], pricing: defaultPricing, pricingMode: "historical", now });

    // Current $0.60 each; the dated November request uses the introductory $0.30.
    expect(analysis.historical).toMatchObject({ undatedRequests: 1, comparableRequests: 2 });
    expect(analysis.historical.currentCostUsd).toBeCloseTo(1.2, 6);
    expect(analysis.historical.historicalCostUsd).toBeCloseTo(0.9, 6);
    expect(analysis.totals.knownCostUsd).toBeCloseTo(0.9, 6);
  });

  it("derives coverage rows from request outcomes, never claiming Exact for unpriced or mixed rows", () => {
    const haiku = { model: "claude-haiku-5-5", inputTokens: 5_000, outputTokens: 100 };
    const aggregateOnly = buildCostAnalysis({ sessions: [usage({ pricingRequests: [request({ ...haiku })] })], pricing: defaultPricing, now });
    expect(aggregateOnly.coverage.rows[0]).toMatchObject({ model: "claude-haiku-5-5", status: "unknown", knownCostUsd: 0, unpricedRequests: 1 });

    const mixed = buildCostAnalysis({ sessions: [usage({ pricingRequests: [request({ ...haiku, requestInputTokens: 5_000 }), request({ ...haiku })] })], pricing: defaultPricing, now });
    expect(mixed.coverage.rows[0]).toMatchObject({ status: "mixed", requestCount: 2, unpricedRequests: 1 });
    expect(mixed.coverage.byStatus.partial).toMatchObject({ models: 0, requests: 0 });
    expect(mixed.coverage.byStatus.exact).toMatchObject({ models: 0, requests: 1 });
  });

  it("splits per-repo days by request time without exposing requests", () => {
    const session = usage({
      startedAt: "2026-12-08T10:00:00.000Z",
      inputTokens: 400_000,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      totalTokens: 400_000,
      pricingRequests: [
        request({ timestamp: "2026-12-08T10:00:00.000Z", inputTokens: 100_000, requestInputTokens: 100_000 }),
        request({ timestamp: "2026-12-11T09:00:00.000Z", inputTokens: 300_000, requestInputTokens: 100_000 }),
      ],
    });
    const snapshot = buildDashboardSnapshot({ sources: [], sourceStats: [], sessions: [session], pricing: defaultPricing });
    expect(snapshot.repos[0]?.days?.map((day) => [day.id, day.totalTokens]).sort()).toEqual([["2026-12-08", 100_000], ["2026-12-11", 300_000]]);
    expect(JSON.stringify(snapshot)).not.toContain("pricingRequests");
  });
});

function request(overrides: Partial<PricingRequest> = {}): PricingRequest {
  return { model: "gpt-6.2-astra", inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0, timestamp: "2026-12-10T10:00:00.000Z", ...overrides };
}

function slice(model: string, inputTokens: number): NonNullable<NormalizedUsage["modelUsage"]>[number] {
  return { model, requestCount: 1, inputTokens, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 10, reasoningTokens: 0, totalTokens: inputTokens + 10, estimatedCostUsd: 0.01 };
}

function usage(overrides: Partial<NormalizedUsage> = {}): NormalizedUsage {
  return {
    id: "id",
    sourceClient: "codex",
    sourceApp: "VS Code",
    sourceAppRaw: "vscode",
    sourcePath: "/tmp/source",
    repoRoot: "/tmp/repo",
    repoName: "repo",
    cwd: "/tmp/repo",
    gitRemoteUrl: undefined,
    gitBranch: undefined,
    title: undefined,
    startedAt: "2026-12-10T10:00:00.000Z",
    endedAt: "2026-12-10T11:00:00.000Z",
    model: "gpt-6.2-astra",
    provider: "openai",
    inputTokens: 100,
    cachedInputTokens: 10,
    outputTokens: 20,
    reasoningTokens: 5,
    reasoningOutputTokens: 5,
    totalTokens: 125,
    tokenAggregationMethod: "direct_usage",
    tokenConfidence: "medium",
    tokenSnapshotCount: 1,
    estimatedCostUsd: 0.01,
    messageCount: 2,
    rawTokenTotal: 125,
    warnings: [],
    userPromptCount: 1,
    assistantMessageCount: 1,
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
    fileEditCount: 1,
    ...overrides,
  };
}
