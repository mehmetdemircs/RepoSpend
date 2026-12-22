import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { OPENCODE_FREE_MODELS, type PricingRequest } from "@repospend/types";
import { buildCostAnalysis } from "./analysis.js";
import { calculateRequestCosts, defaultPricing } from "./pricing.js";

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
