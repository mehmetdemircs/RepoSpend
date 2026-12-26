import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { OPENCODE_FREE_MODELS, type PricingRequest } from "@repospend/types";
import { buildCostAnalysis } from "./analysis.js";
import { calculateRequestCosts, defaultPricing } from "./pricing.js";
import { loadPricingTable } from "./pricing-storage.js";
import { priceRequests } from "./sources/pricing-requests.js";

const free = (overrides: Partial<PricingRequest> = {}): PricingRequest => ({
  model: "big-pickle",
  inputTokens: 1_000,
  cachedInputTokens: 400,
  outputTokens: 50,
  reasoningTokens: 20,
  timestamp: "2026-12-10T00:00:00.000Z",
  sourceClient: "opencode",
  provider: "opencode",
  ...overrides,
});

describe("OpenCode free models", () => {
  it("matches the reviewed docs/opencode-free-models.json list", () => {
    const doc = JSON.parse(fs.readFileSync(new URL("../../../docs/opencode-free-models.json", import.meta.url), "utf8")) as { provider: string; models: Array<{ id: string }>; sources: Array<{ url: string }> };
    expect(doc.provider).toBe("opencode");
    expect(doc.models.map((model) => model.id).sort()).toEqual([...OPENCODE_FREE_MODELS].sort());
    expect(doc.sources.every((source) => source.url.startsWith("https://"))).toBe(true);
    // Paid tables keep positive rates only; free models never become $0 rows.
    for (const model of OPENCODE_FREE_MODELS) expect(Object.hasOwn(defaultPricing, model)).toBe(false);
  });

  it("prices exact OpenCode provider requests at $0 in current and historical modes", () => {
    for (const historical of [false, true]) {
      const result = calculateRequestCosts(OPENCODE_FREE_MODELS.map((model) => free({ model })), defaultPricing, { historical });
      expect(result.costUsd).toBe(0);
      expect(new Set(result.requestCoverage)).toEqual(new Set(["free"]));
      expect(result.warnings).toEqual([]);
      expect(result.assumptions).toContain("free_model:opencode:big-pickle");
    }
  });

  it("does not treat other providers, sources, suffixes or cache writes as free", () => {
    for (const request of [
      free({ provider: "openrouter" }),
      free({ provider: undefined }),
      free({ sourceClient: "codex" }),
      free({ model: "big-pickle-2" }),
      free({ model: "tinsel-alpha-free" }),
      free({ model: "Big-Pickle" }),
      free({ cacheCreationInputTokens: 10 }),
    ]) {
      const result = calculateRequestCosts([request], defaultPricing);
      expect(result.costUsd).toBeUndefined();
      expect(result.requestCoverage).toEqual(["unknown"]);
      expect(result.warnings[0]).toMatch(/^unknown_pricing_model:/);
    }
    // A paid unknown request in the same session stays a visible gap; free requests never mask it.
    const mixed = calculateRequestCosts([free(), free({ provider: "openrouter" })], defaultPricing);
    expect(mixed.costUsd).toBe(0);
    expect(mixed.unpricedTokens).toBeGreaterThan(0);
    expect(mixed.requestCosts).toEqual([0, undefined]);
  });

  it("applies a local $0 row typed in any case, instead of the paid rate its model name inherits", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "repospend-local-zero-")), "pricing.json");
    const request = free({ model: "GPT-5-mini", provider: "Ollama" });
    try {
      expect(calculateRequestCosts([request], defaultPricing).costUsd).toBeGreaterThan(0);
      fs.writeFileSync(file, JSON.stringify({ "Ollama/GPT-5-mini": { inputPerMillion: 0, outputPerMillion: 0, localZero: true } }));
      const pricing = loadPricingTable(file);
      expect(calculateRequestCosts([request], pricing).costUsd).toBe(0);
      // The hosted model keeps its rate.
      expect(calculateRequestCosts([free({ model: "gpt-5-mini", provider: "openai" })], pricing).costUsd).toBeGreaterThan(0);
      const session = { id: "s", sourceClient: "opencode", model: request.model, startedAt: request.timestamp, inputTokens: 1_000, cachedInputTokens: 400, outputTokens: 50, reasoningTokens: 20, totalTokens: 1_070, warnings: [], pricingRequests: [request] };
      const row = (table: typeof pricing) => buildCostAnalysis({ sessions: [session as never], pricing: table, now: new Date("2026-12-18T00:00:00.000Z") }).coverage.rows[0]!;
      expect(row(pricing)).toMatchObject({ knownCostUsd: 0 });
      expect(row(pricing).pricedAs).toBeUndefined();
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
  });

  it("keeps a usable user rate for the exact model ID", () => {
    const pricing = { ...defaultPricing, "big-pickle": { inputPerMillion: 1, outputPerMillion: 2 } };
    const result = calculateRequestCosts([free()], pricing);
    expect(result.requestCoverage).toEqual(["override"]);
    expect(result.costUsd).toBeCloseTo((1_000 * 1 + 70 * 2) / 1_000_000, 9);
    // A zero draft row is not usable, so the verified free rule still applies.
    expect(calculateRequestCosts([free()], { "big-pickle": { inputPerMillion: 0, outputPerMillion: 0 } }).requestCoverage).toEqual(["free"]);
  });

  it("reports free coverage in Cost lab", () => {
    const session = {
      id: "opencode:s", sourceClient: "opencode", sourceApp: "OpenCode", model: "big-pickle", startedAt: "2026-12-10T00:00:00.000Z",
      inputTokens: 1_000, cachedInputTokens: 400, outputTokens: 50, reasoningTokens: 20, totalTokens: 1_070, estimatedCostUsd: 0, warnings: [],
      pricingRequests: [free()],
    };
    const report = buildCostAnalysis({ sessions: [session as never], pricing: defaultPricing, now: new Date("2026-12-18T00:00:00.000Z") });
    expect(report.coverage.byStatus.free).toMatchObject({ models: 1, requests: 1 });
    expect(report.coverage.rows[0]).toMatchObject({ model: "big-pickle", status: "free", knownCostUsd: 0, unpricedRequests: 0 });
  });
});

describe("explicit local $0 rates", () => {
  const key = "ollama/qwen3-coder:30b";
  const local = (overrides: Partial<PricingRequest> = {}) => free({ model: "qwen3-coder:30b", provider: "ollama", ...overrides });
  const optedIn = { ...defaultPricing, [key]: { inputPerMillion: 0, outputPerMillion: 0, localZero: true as const } };

  it("applies only to the chosen provider and model", () => {
    const result = calculateRequestCosts([local(), local({ provider: "Ollama" })], optedIn);
    expect(result).toMatchObject({ costUsd: 0, unpricedTokens: undefined, requestCoverage: ["free", "free"], warnings: [], assumptions: [`local_zero:${key}`] });
    for (const request of [local({ provider: "openrouter" }), local({ provider: "lmstudio" }), local({ provider: undefined }), local({ model: "qwen3-coder:480b" })]) {
      expect(calculateRequestCosts([request], optedIn).costUsd).toBeUndefined();
    }
  });

  it("never infers $0 from blank or zero rates, or accepts it for a hosted provider or a bare model", () => {
    const zero = { inputPerMillion: 0, outputPerMillion: 0 };
    expect(calculateRequestCosts([local()], { ...defaultPricing, [key]: zero, "qwen3-coder:30b": zero }).costUsd).toBeUndefined();
    expect(calculateRequestCosts([local()], { "qwen3-coder:30b": { ...zero, localZero: true } }).costUsd).toBeUndefined();
    expect(calculateRequestCosts([local()], { [key]: { inputPerMillion: 1, outputPerMillion: 0, localZero: true } }).costUsd).toBeUndefined();
    expect(calculateRequestCosts([local({ provider: "openai", model: "gpt-x" })], { "openai/gpt-x": { ...zero, localZero: true } }).costUsd).toBeUndefined();
  });

  it("keeps a provider's own positive rate separate from the bare model", () => {
    const pricing = { "qwen3-coder:30b": { inputPerMillion: 1, outputPerMillion: 1 }, "acme/qwen3-coder:30b": { inputPerMillion: 10, outputPerMillion: 10 } };
    const [acme, other] = calculateRequestCosts([local({ provider: "acme" }), local({ provider: "openrouter" })], pricing).requestCosts;
    expect(acme).toBeCloseTo(other! * 10, 9);
  });

  it("prices a paid provider's model with the user's own provider row, not a hosted card", () => {
    const request = local({ provider: "deepseek", model: "gpt-6.2-sol" });
    const own = { inputPerMillion: 1000, outputPerMillion: 1000 };
    const { costUsd, assumptions } = calculateRequestCosts([request], { ...defaultPricing, "deepseek/gpt-6.2-sol": own });
    expect(costUsd).toBeCloseTo(calculateRequestCosts([local({ model: "own" })], { own }).costUsd!, 9);
    expect(assumptions.join()).not.toContain("local_zero");
  });

  it("keeps the provider when only a session total can be repriced", () => {
    const report = (provider: string, model: string, pricing: typeof defaultPricing) => {
      const { costUsd, modelUsage } = priceRequests([local({ provider, model, sourceClient: "codex" })], pricing);
      const session = { id: "s", sourceClient: "codex", modelUsage, estimatedCostUsd: costUsd, totalTokens: 1_070, warnings: [] } as never;
      return { dashboard: costUsd, lab: buildCostAnalysis({ sessions: [session], pricing, now: new Date("2026-12-11T00:00:00Z") }) };
    };
    const zero = report("ollama", "qwen3-coder:30b", optedIn);
    expect(zero.dashboard).toBe(0);
    expect(zero.lab.totals).toMatchObject({ pricedRequests: 0, pricedAggregates: 1, knownCostUsd: 0 });
    expect(zero.lab.coverage.rows[0]).toMatchObject({ provider: "ollama", status: "free" });
    const own = report("acme", "gpt-6.2-sol", { ...defaultPricing, "acme/gpt-6.2-sol": { inputPerMillion: 1000, outputPerMillion: 1000 } });
    expect(own.lab.totals.knownCostUsd).toBeCloseTo(own.dashboard!, 4);
    const hosted = report("openai", "gpt-6.2-sol", defaultPricing);
    expect(hosted.lab.totals.knownCostUsd).toBeCloseTo(hosted.dashboard!, 4);
    expect(hosted.lab.totals.knownCostUsd).toBeLessThan(own.lab.totals.knownCostUsd / 10);
    expect(hosted.lab.coverage.rows[0]?.provider).toBeUndefined();
  });

  it("names the local provider behind unpriced requests when a hosted one ran the same model", () => {
    const slices = priceRequests([local(), local({ provider: "openrouter" }), local({ provider: "lmstudio" })], defaultPricing).modelUsage!;
    expect(slices).toHaveLength(1);
    expect(slices[0]).toMatchObject({ provider: undefined, unpricedProviders: ["ollama", "lmstudio"] });
    expect(priceRequests([local(), local({ provider: "openrouter" })], optedIn).modelUsage![0]!.unpricedProviders).toBeUndefined();
  });

  it("names the local provider behind paid requests when a hosted one ran the same model, until it is set to $0", () => {
    const requests = [local({ model: "kimi-k3" }), local({ model: "kimi-k3", provider: "moonshotai" })];
    const [slice] = priceRequests(requests, defaultPricing).modelUsage!;
    expect(slice).toMatchObject({ provider: undefined, pricedProviders: ["ollama", "moonshotai"] });
    expect(slice!.unpricedProviders).toBeUndefined();
    const [after] = priceRequests(requests, { ...defaultPricing, "ollama/kimi-k3": { inputPerMillion: 0, outputPerMillion: 0, localZero: true } }).modelUsage!;
    expect(after!.pricedProviders).toEqual(["moonshotai"]);
    expect(after!.estimatedCostUsd).toBeCloseTo(slice!.estimatedCostUsd! / 2, 5);
  });

  it("shows local and paid usage of one model separately and replays local usage on a paid card", () => {
    const requests = [local(), local({ provider: "openrouter" })];
    const session = { id: "s", sourceClient: "opencode", pricingRequests: requests, totalTokens: 2_140, startedAt: requests[0]!.timestamp, warnings: [] } as never;
    const report = buildCostAnalysis({ sessions: [session], pricing: optedIn, whatIf: { targetModel: "gpt-6.2-sol" }, now: new Date("2026-12-11T00:00:00Z") });
    expect(report.coverage.rows.map((row) => [row.model, row.provider, row.status])).toEqual([["qwen3-coder:30b", "ollama", "free"], ["qwen3-coder:30b", undefined, "unknown"]]);
    expect(report.whatIf?.simulatedCostUsd).toBeGreaterThan(0);
    expect(report.whatIfModels).not.toContain(key);
  });
});
