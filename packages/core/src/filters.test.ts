import { describe, expect, it } from "vitest";
import type { NormalizedUsage } from "@repospend/types";
import { filterUsage, sessionPricingNotes, sessionWithRequests } from "./filters.js";
import { defaultPricing } from "./pricing.js";
import { toCsv } from "./aggregate.js";

describe("filterUsage model matching", () => {
  it("matches a session when the filtered model appears in any modelUsage slice", () => {
    const sessions = [
      usage({
        id: "mixed",
        model: "gpt-6-astra",
        modelUsage: [
          { model: "gpt-6-astra", requestCount: 1, inputTokens: 100, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 10, reasoningTokens: 0, totalTokens: 110, estimatedCostUsd: 1 },
          { model: "gpt-6-sol", requestCount: 1, inputTokens: 50, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 5, reasoningTokens: 0, totalTokens: 55, estimatedCostUsd: 0.5 },
        ],
      }),
      usage({ id: "solo", model: "claude-sonnet-5" }),
    ];

    expect(filterUsage(sessions, { model: "gpt-6-sol" }).map((session) => session.id)).toEqual(["mixed"]);
    expect(filterUsage(sessions, { model: "gpt-6-astra" }).map((session) => session.id)).toEqual(["mixed"]);
    expect(filterUsage(sessions, { model: "claude-sonnet-5" }).map((session) => session.id)).toEqual(["solo"]);
    expect(filterUsage(sessions, { model: "unknown-model" })).toEqual([]);
  });

  it("projects only the matching modelUsage slices into a filtered session", () => {
    const sessions = [
      usage({
        id: "mixed",
        model: "gpt-6-astra",
        inputTokens: 150,
        cachedInputTokens: 12,
        cacheCreationInputTokens: 4,
        cacheCreationInputTokens30m: 3,
        cacheCreationInputTokens12h: 1,
        outputTokens: 15,
        reasoningTokens: 2,
        totalTokens: 165,
        estimatedCostUsd: 1.5,
        messageCount: 7,
        modelUsage: [
          { model: "gpt-6-astra", requestCount: 1, inputTokens: 100, cachedInputTokens: 10, cacheCreationInputTokens: 4, cacheCreationInputTokens30m: 3, cacheCreationInputTokens12h: 1, outputTokens: 10, reasoningTokens: 2, totalTokens: 110, estimatedCostUsd: 1 },
          { model: "gpt-6-sol", requestCount: 1, inputTokens: 50, cachedInputTokens: 2, cacheCreationInputTokens: 0, outputTokens: 5, reasoningTokens: 0, totalTokens: 55, estimatedCostUsd: 0.5 },
        ],
      }),
    ];

    const projected = filterUsage(sessions, { model: "gpt-6-sol" })[0]!;
    expect(projected.id).toBe("mixed");
    expect(projected.modelUsage).toHaveLength(1);
    expect(projected.modelUsage?.[0]?.model).toBe("gpt-6-sol");
    expect(projected.inputTokens).toBe(50);
    expect(projected.cachedInputTokens).toBe(2);
    expect(projected.cacheCreationInputTokens).toBe(0);
    expect(projected.outputTokens).toBe(5);
    expect(projected.reasoningTokens).toBe(0);
    expect(projected.totalTokens).toBe(55);
    expect(projected.estimatedCostUsd).toBe(0.5);
    expect(projected.messageCount).toBe(7);
  });

  it("keeps the known subtotal of selected slices and the tokens it leaves out", () => {
    const slice = { requestCount: 1, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
    const session = usage({ id: "partial", estimatedCostUsd: 1, unpricedTokens: 50, modelUsage: [
      { ...slice, model: "gpt-6-sol", inputTokens: 100, totalTokens: 100, estimatedCostUsd: 1, unpricedTokens: 20 },
      { ...slice, model: "mystery", inputTokens: 30, totalTokens: 30, estimatedCostUsd: undefined },
    ] });
    expect(filterUsage([session], { model: ["gpt-6-sol", "mystery"] })[0]).toMatchObject({ estimatedCostUsd: 1, unpricedTokens: 50 });
    expect(filterUsage([session], { model: "gpt-6-sol" })[0]).toMatchObject({ estimatedCostUsd: 1, unpricedTokens: 20 });
    const unknown = filterUsage([session], { model: "mystery" })[0]!;
    expect([unknown.estimatedCostUsd, unknown.unpricedTokens]).toEqual([undefined, 30]);
  });

  it("sums each matching slice once when several selected models appear in one session", () => {
    const sessions = [
      usage({
        id: "mixed",
        model: "gpt-6-astra",
        modelUsage: [
          { model: "gpt-6-astra", requestCount: 1, inputTokens: 100, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 10, reasoningTokens: 0, totalTokens: 110, estimatedCostUsd: 1 },
          { model: "gpt-6-sol", requestCount: 1, inputTokens: 50, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 5, reasoningTokens: 0, totalTokens: 55, estimatedCostUsd: 0.5 },
          { model: "gpt-6-luna", requestCount: 1, inputTokens: 25, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 2, reasoningTokens: 0, totalTokens: 27, estimatedCostUsd: 0.25 },
        ],
      }),
    ];

    const projected = filterUsage(sessions, { model: "gpt-6-astra,gpt-6-sol" })[0]!;
    expect(projected.id).toBe("mixed");
    expect(projected.modelUsage?.map((entry) => entry.model)).toEqual(["gpt-6-astra", "gpt-6-sol"]);
    expect(projected.inputTokens).toBe(150);
    expect(projected.totalTokens).toBe(165);
    expect(projected.estimatedCostUsd).toBe(1.5);
  });

  it("leaves sessions without modelUsage untouched and filters out unselected slices only", () => {
    const legacy = usage({ id: "legacy", model: "gpt-6-astra", inputTokens: 40, totalTokens: 44, estimatedCostUsd: 0.4 });
    const projected = filterUsage([legacy], { model: "gpt-6-astra" });
    expect(projected).toEqual([legacy]);
  });

  it("projects reasoningOutputTokens and labels the session with the selected model", () => {
    const sessions = [
      usage({
        id: "mixed",
        model: "gpt-6-astra",
        outputTokens: 15,
        reasoningTokens: 7,
        reasoningOutputTokens: 7,
        totalTokens: 165,
        estimatedCostUsd: 1.5,
        modelUsage: [
          { model: "gpt-6-astra", requestCount: 1, inputTokens: 100, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 10, reasoningTokens: 2, totalTokens: 110, estimatedCostUsd: 1 },
          { model: "gpt-6-sol", requestCount: 1, inputTokens: 50, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 5, reasoningTokens: 5, totalTokens: 55, estimatedCostUsd: 0.5 },
        ],
      }),
    ];

    const projected = filterUsage(sessions, { model: "gpt-6-sol" })[0]!;
    expect(projected.id).toBe("mixed");
    expect(projected.model).toBe("gpt-6-sol");
    expect(projected.reasoningTokens).toBe(5);
    expect(projected.reasoningOutputTokens).toBe(5);
    expect(projected.outputTokens).toBe(5);
    // JSON and CSV exports carry the same projected identity and totals.
    const exported = JSON.parse(JSON.stringify(projected));
    expect(exported.model).toBe("gpt-6-sol");
    expect(exported.modelUsage).toHaveLength(1);
    const csv = toCsv([projected]);
    expect(csv.split("\n")[1]).toContain("gpt-6-sol");
    expect(csv.split("\n")[1]).not.toContain("gpt-6-astra");
  });

  it("keeps a selected multi-model representative identity without double counting", () => {
    const sessions = [
      usage({
        id: "mixed",
        model: "gpt-6-astra",
        reasoningTokens: 7,
        reasoningOutputTokens: 7,
        modelUsage: [
          { model: "gpt-6-astra", requestCount: 1, inputTokens: 100, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 10, reasoningTokens: 2, totalTokens: 110, estimatedCostUsd: 1 },
          { model: "gpt-6-sol", requestCount: 1, inputTokens: 50, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 5, reasoningTokens: 5, totalTokens: 55, estimatedCostUsd: 0.5 },
          { model: "gpt-6-luna", requestCount: 1, inputTokens: 25, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 2, reasoningTokens: 1, totalTokens: 27, estimatedCostUsd: 0.25 },
        ],
      }),
    ];

    const projected = filterUsage(sessions, { model: "gpt-6-astra,gpt-6-sol" })[0]!;
    expect(projected.model).toBe("gpt-6-astra");
    expect(projected.reasoningTokens).toBe(7);
    expect(projected.reasoningOutputTokens).toBe(7);
    expect(projected.totalTokens).toBe(165);

    const solLuna = filterUsage(sessions, { model: "gpt-6-sol,gpt-6-luna" })[0]!;
    expect(solLuna.model).toBe("gpt-6-sol");
    expect(solLuna.reasoningTokens).toBe(6);
    expect(solLuna.totalTokens).toBe(82);
  });
});

describe("filterUsage pricing notes", () => {
  it("recomputes request pricing warnings for a date slice and keeps unrelated warnings", () => {
    const request = (day: string, provider: string) => ({ model: "big-pickle", inputTokens: 100, cachedInputTokens: 0, outputTokens: 10, reasoningTokens: 0, timestamp: `2026-12-${day}T12:00:00.000Z`, sourceClient: "opencode" as const, provider });
    // Day one ran on OpenCode's own free provider, day two on OpenRouter, which has no rate.
    const session = usage({
      id: "pickle",
      sourceClient: "opencode",
      model: "big-pickle",
      startedAt: "2026-12-10T12:00:00.000Z",
      inputTokens: 200,
      outputTokens: 20,
      totalTokens: 220,
      estimatedCostUsd: undefined,
      pricingRequests: [request("10", "opencode"), request("11", "openrouter")],
      warnings: ["repo_unverified_no_git_root", "unknown_pricing", "unknown_pricing_model:big-pickle", "free_model:opencode:big-pickle"],
    });
    const [dayOne] = filterUsage([session], { from: "2026-12-10", to: "2026-12-10" });
    expect(dayOne?.estimatedCostUsd).toBe(0);
    expect(dayOne?.warnings.sort()).toEqual(["free_model:opencode:big-pickle", "repo_unverified_no_git_root"]);
    const [dayTwo] = filterUsage([session], { from: "2026-12-11", to: "2026-12-11" });
    expect(dayTwo?.estimatedCostUsd).toBeUndefined();
    expect(dayTwo?.warnings.sort()).toEqual(["repo_unverified_no_git_root", "unknown_pricing", "unknown_pricing_model:big-pickle"]);
    // Day splits pass the whole session's notes once; the result matches the default.
    const notes = sessionPricingNotes(session, defaultPricing);
    expect(sessionWithRequests(session, [session.pricingRequests![0]!], defaultPricing, notes).warnings.sort()).toEqual(dayOne!.warnings);
    expect(sessionPricingNotes({ ...session, warnings: [] }, defaultPricing).size).toBe(0);
  });

  it("drops the pricing notes of models a model filter excludes", () => {
    const request = (model: string) => ({ model, inputTokens: 100, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0, requestInputTokens: 100, timestamp: "2026-12-10T12:00:00.000Z", sourceClient: "codex" as const });
    const requests = [request("gpt-6.2-astra"), request("mystery-model-x")];
    const session = sessionWithRequests(usage({ id: "mixed", model: "gpt-6.2-astra", warnings: ["repo_unverified_no_git_root"] }), requests, defaultPricing);
    const gap = ["repo_unverified_no_git_root", "unknown_pricing", "unknown_pricing_model:mystery-model-x"];
    expect(session.warnings).toEqual(gap);

    const [priced] = filterUsage([session], { model: "gpt-6.2-astra" }, defaultPricing);
    expect(priced?.unpricedTokens).toBeUndefined();
    expect(priced?.warnings).toEqual(["repo_unverified_no_git_root"]);
    expect(filterUsage([session], { model: "mystery-model-x" }, defaultPricing)[0]?.warnings).toEqual(gap);
    expect(filterUsage([session], { model: ["gpt-6.2-astra", "mystery-model-x"] }, defaultPricing)[0]?.warnings).toEqual(gap);
  });
});

function usage(overrides: Partial<NormalizedUsage>): NormalizedUsage {
  return {
    id: "id",
    sourceClient: "codex",
    sourceApp: "VS Code",
    sourceAppRaw: "vscode",
    sourcePath: "/tmp/source",
    repoRoot: "/tmp/repo",
    repoName: "repo",
    cwd: "/tmp/repo",
    startedAt: "2026-10-20T10:00:00.000Z",
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    warnings: [],
    ...overrides,
  } as NormalizedUsage;
}

describe("filterUsage Claude fast mode", () => {
  const request = (timestamp: string, model: string) => ({
    model, timestamp, sourceClient: "claude" as const, inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 100_000, reasoningTokens: 0, requestInputTokens: 1_000_000,
  });
  const fastOnly = usage({
    id: "fast", model: "claude-opus-5-5", estimatedCostUsd: 24, inputTokens: 2_000_000, outputTokens: 200_000, totalTokens: 2_200_000,
    pricingRequests: [request("2026-12-10T10:00:00.000Z", "claude-opus-5-5-fast-mode"), request("2026-12-11T10:00:00.000Z", "claude-opus-5-5-fast-mode")],
  });

  it("keeps fast-mode requests and their price when filtering by the base model", () => {
    const [filtered] = filterUsage([fastOnly], { model: "claude-opus-5-5" });

    expect(filtered?.pricingRequests).toHaveLength(2);
    expect(filtered?.estimatedCostUsd).toBe(24);
    expect(filtered?.totalTokens).toBe(2_200_000);
  });

  it("finds fast-only sessions by effective pricing ID even without model slices", () => {
    const result = filterUsage([fastOnly], { model: "claude-opus-5-5-fast-mode" });
    expect(result).toHaveLength(1);
    expect(result[0]?.pricingRequests).toHaveLength(2);
    expect(result[0]?.estimatedCostUsd).toBe(24);
  });

  it("keeps a partially dated fast-only slice under its session model and fast price", () => {
    const [sliced] = filterUsage([fastOnly], { from: "2026-12-11", to: "2026-12-11", model: "claude-opus-5-5" });

    expect(sliced?.model).toBe("claude-opus-5-5");
    expect(sliced?.pricingRequests?.map((entry) => entry.model)).toEqual(["claude-opus-5-5-fast-mode"]);
    expect(sliced?.estimatedCostUsd).toBeCloseTo(12);
    expect(sliced?.totalTokens).toBe(1_100_000);
  });

  it("keeps fast slices of mixed sessions under the base model filter and isolates them under the fast id", () => {
    const mixed = usage({
      id: "mixed-fast", model: "claude-opus-5-5", estimatedCostUsd: 18, inputTokens: 2_000_000, outputTokens: 200_000, totalTokens: 2_200_000,
      modelUsage: [
        { model: "claude-opus-5-5", requestCount: 1, inputTokens: 1_000_000, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 100_000, reasoningTokens: 0, totalTokens: 1_100_000, estimatedCostUsd: 6 },
        { model: "claude-opus-5-5-fast-mode", requestCount: 1, inputTokens: 1_000_000, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 100_000, reasoningTokens: 0, totalTokens: 1_100_000, estimatedCostUsd: 12 },
      ],
      pricingRequests: [request("2026-12-10T10:00:00.000Z", "claude-opus-5-5"), request("2026-12-11T10:00:00.000Z", "claude-opus-5-5-fast-mode")],
    });

    expect(filterUsage([mixed], { model: "claude-opus-5-5" })[0]).toMatchObject({ estimatedCostUsd: 18, totalTokens: 2_200_000 });
    expect(filterUsage([mixed], { model: "claude-opus-5-5-fast-mode" })[0]).toMatchObject({ estimatedCostUsd: 12, totalTokens: 1_100_000, model: "claude-opus-5-5" });
  });
});
