import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { NormalizedUsage, PricingRequest } from "@repospend/types";
import { buildCostAnalysis, buildDashboardSnapshot, calculateRequestCosts, defaultPricing, filterUsage, scanCopilot, sessionAnalysisItems } from "./index.js";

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
    expect(analysis.tasks.unpricedTaskCount).toBe(1);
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
    expect(analysis.weekly.byModel[0]).toMatchObject({ id: "gpt-6.2-astra" });
    expect(analysis.weekly.byRepo[0]?.deltaUsd).toBeCloseTo(analysis.weekly.deltaUsd, 6);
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
      expect(analysis.totals).toMatchObject({ knownCostUsd: 0, pricedRequests: 0, unpricedRequests: 1 });
      expect(analysis.whatIf).toMatchObject({ comparableRequests: 0, excludedRequests: 1 });
      expect(analysis.coverage.rows[0]).toMatchObject({ status: "unknown", unpricedRequests: 1 });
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
    expect(mixed.coverage.rows[0]).toMatchObject({ status: "partial", requestCount: 2, unpricedRequests: 1 });
    expect(mixed.coverage.byStatus.partial.models).toBe(1);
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
