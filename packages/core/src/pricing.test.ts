import { loadPricingTable, savePricingTable } from "./pricing-storage.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizePricingModelId, overduePricingNotices, resolvePricingForModel } from "@repospend/types";
import { afterEach, describe, expect, it } from "vitest";
import { latestModels, calculateCostUsd, calculateRequestCosts, calculateRequestCostsUsd, currentPricing, defaultPricing, pricingAtDate, pricingContextRules, pricingCoverageForModel, pricingInfo, pricingOverrides, scheduledPricingChanges } from "./pricing.js";
import { normalizeAntigravityModel } from "./sources/antigravity.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("smaller model sizes", () => {
  it("never charges a smaller size at the larger model's rate", () => {
    for (const model of ["gpt-4.1-mini", "gpt-4.1-nano-2025-04-14", "gemini-3-flash-lite", "gemini-3.5-flash-lite-preview"]) {
      expect(pricingCoverageForModel(model, defaultPricing), model).toBe("unknown");
    }
    for (const model of ["gpt-4.1-2025-04-14", "gemini-3-flash-preview", "gpt-5-mini", "raptor-mini"]) {
      expect(pricingCoverageForModel(model, defaultPricing), model).not.toBe("unknown");
    }
  });
});

describe("pricing persistence", () => {
  it("persists only custom or intentionally changed rows", () => {
    const custom = {
      inputPerMillion: 0.5,
      cachedInputPerMillion: 0.05,
      outputPerMillion: 2,
    };
    const pricing = {
      ...defaultPricing,
      "gpt-5.6-luna": { ...defaultPricing["gpt-5.6-luna"]!, outputPerMillion: 1.3 },
      "custom-model": custom,
    };

    expect(pricingOverrides(pricing)).toEqual({
      "gpt-5.6-luna": { ...defaultPricing["gpt-5.6-luna"]!, outputPerMillion: 1.3 },
      "custom-model": custom,
    });
  });

  it("migrates a legacy full pricing file to the current Terra and Luna defaults", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-pricing-"));
    tempDirs.push(directory);
    const pricingPath = path.join(directory, "pricing.json");
    const newModels = new Set(["gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "claude-fable-5-1", "claude-mythos-5-1", "claude-opus-5-5", "claude-opus-5"]);
    const previousBundledRows = Object.fromEntries(Object.entries(defaultPricing).filter(([model]) => !newModels.has(model)));
    const legacyFullTable = {
      ...previousBundledRows,
      "gpt-5.6-terra": { inputPerMillion: 2.5, cachedInputPerMillion: 0.25, cacheCreationInputPerMillion: 3.125, outputPerMillion: 15, reasoningOutputPerMillion: 15 },
      "gpt-5.6-luna": { inputPerMillion: 1, cachedInputPerMillion: 0.1, cacheCreationInputPerMillion: 1.25, outputPerMillion: 6, reasoningOutputPerMillion: 6 },
      "claude-sonnet-5": { ...defaultPricing["claude-sonnet-5"], note: "Anthropic introductory pricing through August 31, 2026. Standard pricing from September 1, 2026 is $3 input / $15 output per 1M tokens." },
    };
    fs.writeFileSync(pricingPath, `${JSON.stringify(legacyFullTable)}\n`);

    const loaded = loadPricingTable(pricingPath);

    expect(loaded["gpt-5.6-terra"]).toEqual(defaultPricing["gpt-5.6-terra"]);
    expect(loaded["gpt-5.6-luna"]).toEqual(defaultPricing["gpt-5.6-luna"]);
    expect(loaded["claude-sonnet-5"]).toEqual(defaultPricing["claude-sonnet-5"]);
    expect(loaded["gpt-6-astra"]).toEqual(defaultPricing["gpt-6-astra"]);
    expect(loaded["claude-opus-5-5"]).toEqual(defaultPricing["claude-opus-5-5"]);
  });

  it("preserves a sparse user override instead of treating it as a legacy full table", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-pricing-"));
    tempDirs.push(directory);
    const pricingPath = path.join(directory, "pricing.json");
    const override = { inputPerMillion: 0.1, outputPerMillion: 0.8 };
    savePricingTable(pricingPath, { "gpt-5.6-luna": override });

    expect(loadPricingTable(pricingPath)["gpt-5.6-luna"]).toEqual(override);
  });
});

describe("GPT-6.1 Sol pricing", () => {
  const usage = (model: string) => ({ model, inputTokens: 1_400_000, cachedInputTokens: 200_000, cacheCreationInputTokens: 200_000, outputTokens: 300_000, reasoningTokens: 100_000 });

  it.each(["gpt-6.1-sol", "GPT-6.1-SOL", "copilot/gpt-6.1-sol", "gpt-6.1-sol-2026-09-29", "gpt-6.1-sol-20260929"])("uses the explicit card for %s", (model) => {
    expect(resolvePricingForModel(model, defaultPricing).sourceModel).toBe("gpt-6.1-sol");
    expect(calculateCostUsd(usage(model), defaultPricing)).toBe(6.52);
  });

  it("keeps GPT-6 Sol's original cache rate and inherits the newest same-tier card for future Sol versions", () => {
    expect(calculateCostUsd(usage("gpt-6-sol"), defaultPricing)).toBe(6.54);
    expect(resolvePricingForModel("gpt-6.3-sol", defaultPricing)).toMatchObject({ sourceModel: "gpt-6.2-sol", inherited: true });
    expect(resolvePricingForModel("gpt-6.1-astra", defaultPricing).sourceModel).toBe("gpt-6-astra");
    expect(calculateCostUsd(usage("gpt-6.1-sol-fast-mode"), defaultPricing)).toBeUndefined();
  });

  it("adds the new card to saved tables and preserves custom base and snapshot overrides", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-sol61-"));
    tempDirs.push(dir);
    const file = path.join(dir, "pricing.json");
    const custom = { inputPerMillion: 3, cachedInputPerMillion: 0.3, outputPerMillion: 12 };
    savePricingTable(file, { "gpt-6-sol": custom });
    expect(loadPricingTable(file)["gpt-6.1-sol"]).toMatchObject({ inputPerMillion: 2, cachedInputPerMillion: 0.1, cacheCreationInputPerMillion: 2.5, outputPerMillion: 10 });
    expect(loadPricingTable(file)["gpt-6.1-sol"]).toEqual(defaultPricing["gpt-6.1-sol"]);
    expect(loadPricingTable(file)["gpt-6-sol"]).toEqual(custom);
    savePricingTable(file, { "gpt-6.1-sol": custom });
    expect(loadPricingTable(file)["gpt-6.1-sol"]).toEqual(custom);
    const snapshot = "gpt-6.1-sol-2026-09-29";
    for (const model of [snapshot, snapshot.toUpperCase(), `copilot/${snapshot}`, `copilot/${snapshot.toUpperCase()}`]) {
      expect(resolvePricingForModel(model, { ...defaultPricing, [snapshot]: custom })).toMatchObject({ pricing: custom, sourceModel: snapshot, inherited: false });
    }
    expect(normalizePricingModelId(`copilot/${snapshot.toUpperCase()}`)).toBe(snapshot);
  });
});

describe("new model pricing", () => {
  const usageFor = (model: string) => ({
    model,
    inputTokens: 1_400_000,
    cachedInputTokens: 200_000,
    cacheCreationInputTokens: 200_000,
    cacheCreationInputTokens5m: 100_000,
    cacheCreationInputTokens1h: 100_000,
    outputTokens: 300_000,
    reasoningTokens: 100_000,
  });

  it("uses exact GPT-6 Standard short-context rates across token buckets", () => {
    expect(calculateCostUsd(usageFor("gpt-6-astra"), defaultPricing)).toBe(32.7);
    expect(calculateCostUsd(usageFor("gpt-6-sol"), defaultPricing)).toBe(6.54);
    expect(calculateCostUsd(usageFor("gpt-6-luna"), defaultPricing)).toBe(0.327);
  });

  it("uses the new Claude cache-read rates and dated model IDs", () => {
    expect(calculateCostUsd(usageFor("claude-fable-5-1"), defaultPricing)).toBe(33.3);
    expect(calculateCostUsd(usageFor("claude-fable-5-1-20260901"), defaultPricing)).toBe(33.3);
    expect(calculateCostUsd(usageFor("claude-mythos-5-1"), defaultPricing)).toBe(33.3);
    expect(calculateCostUsd(usageFor("claude-opus-5-5"), defaultPricing)).toBe(13.34);
    expect(calculateCostUsd(usageFor("claude-opus-5-5-20260922"), defaultPricing)).toBe(13.34);
  });
});


describe("September 28 pricing refresh", () => {
  const usage = (model: string) => ({ model, inputTokens: 1_300_000, cachedInputTokens: 200_000, cacheCreationInputTokens: 100_000, outputTokens: 300_000, reasoningTokens: 100_000 });
  it("uses post-promotion Sol pricing and its alias, with the promotion kept for historical dates", () => {
    expect(calculateCostUsd(usage("gpt-5.6-sol"), defaultPricing)).toBe(17.725);
    expect(calculateCostUsd(usage("gpt-5.6"), defaultPricing)).toBe(17.725);
    expect(calculateCostUsd(usage("gpt-5.6-sol"), pricingAtDate(defaultPricing, "2026-11-30"))).toBe(12.58);
    expect(calculateCostUsd(usage("gpt-5.6"), pricingAtDate(defaultPricing, "2026-11-30T23:59:59Z"))).toBe(12.58);
  });
  it.each(["claude-sonnet-5-5", "claude-sonnet-5.5", "claude-sonnet-5-5-20260928", "copilot/claude-sonnet-5.5"])("resolves %s to the explicit Sonnet 5.5 card", (model) => {
    expect(resolvePricingForModel(model, defaultPricing).sourceModel).toBe("claude-sonnet-5-5");
    // Unsplit cache writes use the 5-minute default write rate.
    expect(calculateCostUsd(usage(model), defaultPricing)).toBe(6.27);
  });
  it.each([
    ["gemini-3.6-flash", 2.34], ["gemini-3.7-flash", 2.34], ["gemini-3.8-flash", 2.34],
    ["mai-code-1.1-flash", 0.704], ["grok-4.5", 4.7], ["grok-4.6", 4.7], ["grok-4.7", 4.7], ["kimi-k3", 9.36],
  ])("prices Copilot alias %s", (model, cost) => {
    expect(calculateCostUsd(usage(`copilot/${model}-preview`), defaultPricing)).toBe(cost);
  });
  it.each(["claude-opus-5-5-fast-mode", "claude-opus-5.5-fast-mode", "claude-opus-5-5-20260922-fast-mode"])("prices fast cache buckets for %s", (model) => {
    expect(calculateCostUsd({ model, inputTokens: 1_400_000, cachedInputTokens: 200_000, cacheCreationInputTokens: 200_000, cacheCreationInputTokens5m: 100_000, cacheCreationInputTokens1h: 100_000, outputTokens: 300_000, reasoningTokens: 0 }, defaultPricing)).toBe(22.68);
  });
  it("migrates old Sol defaults in a full settings file but preserves custom rates", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-sol-")); tempDirs.push(dir);
    const file = path.join(dir, "pricing.json");
    const oldSol = { inputPerMillion: 5, cachedInputPerMillion: 0.5, cacheCreationInputPerMillion: 6.25, outputPerMillion: 30, reasoningOutputPerMillion: 30 };
    const oldAlias = { ...oldSol, note: "GPT-5.6 Sol flagship tier. OpenAI preview pricing lists Sol at $5 input / $30 output per 1M tokens, cache writes at 1.25x input, and cache reads at a 90% discount." };
    savePricingTable(file, { ...defaultPricing, "gpt-5.6-sol": oldSol, "gpt-5.6": oldAlias });
    expect(loadPricingTable(file)["gpt-5.6-sol"]).toEqual(defaultPricing["gpt-5.6-sol"]);
    expect(loadPricingTable(file)["gpt-5.6"]).toEqual(defaultPricing["gpt-5.6"]);
    savePricingTable(file, { "gpt-5.6-sol": oldSol, "gpt-5.6": oldAlias });
    expect(loadPricingTable(file)["gpt-5.6-sol"]).toEqual(oldSol);
    expect(loadPricingTable(file)["gpt-5.6"]).toEqual(oldAlias);
    savePricingTable(file, { ...defaultPricing, "gpt-5.6-sol": { ...oldSol, outputPerMillion: 22 } });
    expect(loadPricingTable(file)["gpt-5.6-sol"]?.outputPerMillion).toBe(22);
  });
});

describe("October pricing corrections", () => {
  const usage = (model: string, inputTokens = 100_000) => ({ model, inputTokens, cachedInputTokens: 20_000, cacheCreationInputTokens: 20_000, cacheCreationInputTokens5m: 10_000, cacheCreationInputTokens1h: 10_000, outputTokens: 10_000, reasoningTokens: 0 });

  it.each(["claude-haiku-5-5", "CLAUDE-HAIKU-5.5", "claude-haiku-5-5-20261007", "copilot/claude-haiku-5.5"])("prices %s at the exact 100K boundary and above it", (model) => {
    expect(resolvePricingForModel(model, defaultPricing).sourceModel).toBe("claude-haiku-5-5");
    expect(calculateCostUsd(usage(model), defaultPricing, 100_000)).toBe(0.01445);
    expect(calculateCostUsd(usage(model, 100_001), defaultPricing, 100_001)).toBe(0.072251);
    expect(calculateCostUsd(usage(model), defaultPricing)).toBeUndefined();
    expect(calculateCostUsd(usage(`${model}-fast-mode`), defaultPricing, 100_000)).toBeUndefined();
  });

  it("sums request prices without applying a tier to the session or rounding each request", () => {
    const requests = Array.from({ length: 100 }, () => ({ ...usage("claude-haiku-5-5", 2), cachedInputTokens: 0, cacheCreationInputTokens: 0, cacheCreationInputTokens5m: 0, cacheCreationInputTokens1h: 0, outputTokens: 0, requestInputTokens: 2 }));
    expect(calculateRequestCostsUsd(requests, defaultPricing)).toBe(0.00002);
    expect(calculateRequestCostsUsd([usage("unknown")], defaultPricing)).toBeUndefined();
    expect(calculateRequestCosts([usage("claude-haiku-5-5")], defaultPricing).warnings).toEqual(["unknown_request_context"]);
  });

  it("keeps custom snapshot overrides and separately editable long-context rates", () => {
    const snapshot = "claude-haiku-5-5-20261007";
    const custom = { inputPerMillion: 7, outputPerMillion: 9 };
    expect(calculateCostUsd({ ...usage(snapshot), cachedInputTokens: 0, cacheCreationInputTokens: 0, cacheCreationInputTokens5m: 0, cacheCreationInputTokens1h: 0 }, { ...defaultPricing, [snapshot]: custom })).toBe(0.79);
    expect(calculateCostUsd(usage("claude-haiku-5-5"), { ...defaultPricing, "claude-haiku-5-5-long-context": { ...defaultPricing["claude-haiku-5-5-long-context"]!, outputPerMillion: 3 } }, 100_001)).toBe(0.07725);
  });

  it("corrects only Sonnet 5.5 and adds Gemini Argon aliases", () => {
    expect(defaultPricing["claude-sonnet-5-5"]?.cachedInputPerMillion).toBe(0.1);
    expect(defaultPricing["claude-sonnet-5"]?.cachedInputPerMillion).toBe(0.2);
    for (const model of ["gemini-4-argon", "copilot/gemini-4-argon-preview"]) {
      expect(resolvePricingForModel(model, defaultPricing).sourceModel).toBe("gemini-4-argon");
      expect(calculateCostUsd({ ...usage(model), cacheCreationInputTokens: 0, cacheCreationInputTokens5m: 0, cacheCreationInputTokens1h: 0 }, defaultPricing)).toBe(0.524);
    }
  });

  it("migrates stale Sonnet defaults only in legacy full tables and keeps custom rows", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-october-"));
    tempDirs.push(directory);
    const file = path.join(directory, "pricing.json");
    const oldSonnet = { ...defaultPricing["claude-sonnet-5-5"]!, cachedInputPerMillion: 0.2 };
    savePricingTable(file, { ...defaultPricing, "claude-sonnet-5-5": oldSonnet });
    expect(loadPricingTable(file)["claude-sonnet-5-5"]?.cachedInputPerMillion).toBe(0.1);
    savePricingTable(file, { "claude-sonnet-5-5": oldSonnet });
    expect(loadPricingTable(file)["claude-sonnet-5-5"]).toEqual(oldSonnet);
    const custom = { ...oldSonnet, outputPerMillion: 7 };
    savePricingTable(file, { ...defaultPricing, "claude-sonnet-5-5": custom });
    expect(loadPricingTable(file)["claude-sonnet-5-5"]).toEqual(custom);
    expect(pricingOverrides(defaultPricing)).toEqual({});
  });

  it("keeps Haiku's separately editable tiers when only the base card is customized", () => {
    const pricing = { ...defaultPricing, "claude-haiku-5-5": { ...defaultPricing["claude-haiku-5-5"]!, inputPerMillion: 0.2 } };
    // The canonical flat-override exception is a GPT-only policy: Haiku keeps its
    // established contract — a customized base plus the unchanged long-context card
    // still reprices large requests at the long tier (0.15 + 0.025), not flat (0.065).
    expect(calculateCostUsd({ model: "claude-haiku-5-5", inputTokens: 300_000, cachedInputTokens: 0, cacheCreationInputTokens: 0, cacheCreationInputTokens5m: 0, cacheCreationInputTokens1h: 0, outputTokens: 10_000, reasoningTokens: 0 }, pricing, 300_000)).toBe(0.175);
    // Unknown request lengths stay unpriced, and an exact custom snapshot keeps its flat authority.
    expect(calculateCostUsd(usage("claude-haiku-5-5"), pricing)).toBeUndefined();
    const snapshot = { "claude-haiku-5-5-20261007": { inputPerMillion: 7, outputPerMillion: 9 } };
    expect(calculateCostUsd({ model: "claude-haiku-5-5-20261007", inputTokens: 300_000, cachedInputTokens: 0, cacheCreationInputTokens: 0, cacheCreationInputTokens5m: 0, cacheCreationInputTokens1h: 0, outputTokens: 10_000, reasoningTokens: 0 }, { ...defaultPricing, ...snapshot }, 300_000)).toBe(2.19);
  });

  it("does not let an invalid internal context card inherit the base tier", () => {
    const high = "claude-haiku-5-5-long-context";
    const pricing = { ...defaultPricing, [high]: { ...defaultPricing[high]!, inputPerMillion: 0 } };
    expect(resolvePricingForModel(high, pricing).inherited).toBe(false);
    expect(resolvePricingForModel(high, pricing).sourceModel).not.toBe("claude-haiku-5-5");
  });

  it("does not fall back to an internal context card or older generation when the base card is invalid", () => {
    const pricing = { ...defaultPricing, "claude-haiku-5-5": { ...defaultPricing["claude-haiku-5-5"]!, inputPerMillion: 0 } };
    expect(resolvePricingForModel("claude-haiku-5-5", pricing).sourceModel).not.toBe("claude-haiku-5-5-long-context");
    expect(calculateCostUsd(usage("claude-haiku-5-5"), pricing)).toBeUndefined();
    expect(calculateCostUsd(usage("claude-haiku-5-5"), pricing, 100_000)).toBeUndefined();
    expect(calculateCostUsd(usage("copilot/claude-haiku-5.5-20261007"), pricing)).toBeUndefined();
  });
});


describe("GPT-6.1 Terra pricing", () => {
  const usage = (model: string, inputTokens = 100_000) => ({
    model,
    inputTokens,
    cachedInputTokens: 80_000,
    cacheCreationInputTokens: 15_000,
    outputTokens: 10_000,
    reasoningTokens: 0,
  });

  it.each(["gpt-6.1-terra", "GPT-6.1-TERRA", "copilot/gpt-6.1-terra", "gpt-6.1-terra-2026-10-26", "gpt-6.1-terra-20261026"])("uses the explicit card for %s", (model) => {
    expect(resolvePricingForModel(model, defaultPricing).sourceModel).toBe("gpt-6.1-terra");
    // billable input 5K * 1 + cached 80K * 0.05 + generic write 15K * 1.25 + output 10K * 5
    expect(calculateCostUsd(usage(model), defaultPricing)).toBe(0.07775);
  });

  it("does not inherit the older 5.6 Terra card", () => {
    const resolution = resolvePricingForModel("gpt-6.1-terra", defaultPricing);
    expect(resolution.pricing.inputPerMillion).toBe(1);
    expect(resolution.pricing.outputPerMillion).toBe(5);
    expect(resolution.pricing.inputPerMillion).not.toBe(defaultPricing["gpt-5.6-terra"]!.inputPerMillion);
  });

  it("prices 30m and 12h cache writes at their own rates", () => {
    expect(
      calculateCostUsd(
        { ...usage("gpt-6.1-terra"), cacheCreationInputTokens30m: 10_000, cacheCreationInputTokens12h: 5_000 },
        defaultPricing,
      ),
    ).toBe(0.084);
  });

  it("prefers an exact custom Terra row over bundled defaults and never invents a long-context card", () => {
    const custom = { inputPerMillion: 0.5, outputPerMillion: 2 };
    const pricing = { ...defaultPricing, "gpt-6.1-terra": custom };
    expect(resolvePricingForModel("gpt-6.1-terra", pricing).pricing).toEqual(custom);
    expect(calculateCostUsd({ model: "gpt-6.1-terra", inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 100_000, reasoningTokens: 0 }, pricing)).toBe(0.7);
  });
});

describe("OpenAI request-level long-context pricing", () => {
  const request = (model: string, inputTokens: number) => ({ model, inputTokens, cachedInputTokens: 0, outputTokens: 10_000, reasoningTokens: 0, requestInputTokens: inputTokens });

  it("prices GPT-6.1 Sol requests at the long-context tier only above 272K input tokens", () => {
    expect(calculateRequestCostsUsd([request("gpt-6.1-sol", 300_000)], defaultPricing)).toBe(1.35);
    expect(calculateRequestCostsUsd([request("gpt-6.1-sol", 272_000)], defaultPricing)).toBe(0.644);
    expect(calculateRequestCostsUsd([request("gpt-6.1-sol", 272_001)], defaultPricing)).toBe(1.238004);
  });

  it("applies the long-context card to Terra requests in both GPT generations", () => {
    expect(calculateRequestCostsUsd([request("gpt-6.1-terra", 300_000)], defaultPricing)).toBe(0.675);
    expect(calculateRequestCostsUsd([request("gpt-5.6-terra", 300_000)], defaultPricing)).toBe(1.38);
  });

  it("applies the published GPT-5.x long-context tiers strictly above 272K input tokens", () => {
    // gpt-5.6-sol: short 272K = 272K*5 + 10K*30 = 1.66; long = 272001*10 + 10K*45.
    expect(calculateRequestCostsUsd([request("gpt-5.6-sol", 272_000)], defaultPricing)).toBe(1.66);
    expect(calculateRequestCostsUsd([request("gpt-5.6-sol", 272_001)], defaultPricing)).toBe(3.17001);
    expect(calculateRequestCostsUsd([request("gpt-5.6-terra", 300_000)], defaultPricing)).toBe(1.38);
    expect(calculateRequestCostsUsd([request("gpt-5.6-luna", 300_000)], defaultPricing)).toBe(0.138);
    expect(calculateRequestCostsUsd([request("gpt-5.5", 300_000)], defaultPricing)).toBe(3.45);
    expect(calculateRequestCostsUsd([request("gpt-5.5-pro", 300_000)], defaultPricing)).toBe(20.7);
    expect(calculateRequestCostsUsd([request("gpt-5.4", 300_000)], defaultPricing)).toBe(1.725);
    expect(calculateRequestCostsUsd([request("gpt-5.4-pro", 300_000)], defaultPricing)).toBe(20.7);
    // mini/nano have no published long-context tier and stay flat.
    expect(calculateRequestCostsUsd([request("gpt-5.4-mini", 300_000)], defaultPricing)).toBe(0.27);
    expect(calculateRequestCostsUsd([request("gpt-5.4-nano", 300_000)], defaultPricing)).toBe(0.0725);
  });

  it("applies the Sol long-context card through the gpt-5.6 alias and dated snapshots", () => {
    for (const model of ["gpt-5.6", "gpt-5.6-sol-2026-10-26", "gpt-5.6-sol-20261026", "copilot/gpt-5.6-sol"]) {
      expect(calculateRequestCostsUsd([request(model, 300_000)], defaultPricing)).toBe(3.45);
      expect(calculateRequestCostsUsd([{ ...request(model, 300_000), sourceClient: "copilot" as const }], defaultPricing)).toBe(2.7);
    }
  });

  it("keeps a canonical custom flat override above 272K on GPT-5.x cards and honors a custom long card", () => {
    const pricing = { ...defaultPricing, "gpt-5.6-sol": { inputPerMillion: 0.5, outputPerMillion: 2 } };
    expect(calculateRequestCostsUsd([request("gpt-5.6-sol", 300_000)], pricing)).toBe(0.17);
    const tiered = { ...pricing, "gpt-5.6-sol-long-context": { inputPerMillion: 4, outputPerMillion: 16 } };
    expect(calculateRequestCostsUsd([request("gpt-5.6-sol", 300_000)], tiered)).toBe(1.36);
  });

  it("flags unknown request length at short-context rates and a missing long card on GPT-5.x", () => {
    const unknown = calculateRequestCosts([{ ...request("gpt-5.6-terra", 100_000), requestInputTokens: undefined }], defaultPricing);
    expect(unknown.costUsd).toBe(0.32);
    expect(unknown.assumptions).toEqual(["assumed_short_context_rates:gpt-5.6-terra"]);
    const pricing = { ...defaultPricing };
    delete pricing["gpt-5.4-long-context"];
    const missing = calculateRequestCosts([request("gpt-5.4", 300_000)], pricing);
    expect(missing.costUsd).toBe(0.9);
    expect(missing.assumptions).toEqual(["missing_long_context_pricing:gpt-5.4"]);
  });

  it("assumes short-context rates and flags usage when request size is unknown", () => {
    const result = calculateRequestCosts([{ ...request("gpt-6-sol", 100_000), requestInputTokens: undefined }], defaultPricing);
    expect(result.costUsd).toBe(0.3);
    expect(result.assumptions).toEqual(["assumed_short_context_rates:gpt-6-sol"]);
  });

  it("falls back to base rates with an assumption when a saved table lacks the long-context card", () => {
    const pricing = { ...defaultPricing };
    delete pricing["gpt-6.1-terra-long-context"];
    const result = calculateRequestCosts([request("gpt-6.1-terra", 300_000)], pricing);
    expect(result.costUsd).toBe(0.35);
    expect(result.assumptions).toEqual(["missing_long_context_pricing:gpt-6.1-terra"]);
  });

  it("uses a custom long-context row when the user saved one", () => {
    const pricing = { ...defaultPricing, "gpt-6.1-terra-long-context": { inputPerMillion: 10, outputPerMillion: 40 } };
    expect(calculateRequestCostsUsd([request("gpt-6.1-terra", 300_000)], pricing)).toBe(3.4);
  });

  it("preserves a canonical custom flat override instead of selecting the bundled long-context card", () => {
    const pricing = { ...defaultPricing, "gpt-6.1-terra": { inputPerMillion: 0.5, outputPerMillion: 2 } };
    // 300K * 0.5 + 10K * 2 with the user's flat card — not 0.675 at bundled long-context rates.
    expect(calculateRequestCostsUsd([request("gpt-6.1-terra", 300_000)], pricing)).toBe(0.17);
    expect(calculateRequestCostsUsd([request("gpt-6.1-terra", 100_000)], pricing)).toBe(0.07);
  });

  it("keeps flat overrides loaded from a sparse saved pricing file", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-pricing-"));
    tempDirs.push(directory);
    const pricingPath = path.join(directory, "pricing.json");
    savePricingTable(pricingPath, { "gpt-6.1-terra": { inputPerMillion: 0.5, outputPerMillion: 2 } });

    const loaded = loadPricingTable(pricingPath);
    expect(loaded["gpt-6.1-terra"]).toEqual({ inputPerMillion: 0.5, outputPerMillion: 2 });
    expect(calculateRequestCostsUsd([request("gpt-6.1-terra", 300_000)], loaded)).toBe(0.17);
  });

  it("keeps an exact custom snapshot flat at long-context sizes", () => {
    const pricing = { ...defaultPricing, "gpt-6.1-terra-2026-10-26": { inputPerMillion: 0.5, outputPerMillion: 2 } };
    expect(calculateRequestCostsUsd([request("gpt-6.1-terra-2026-10-26", 300_000)], pricing)).toBe(0.17);
  });

  it("still tiers when the user also customized the long-context card", () => {
    const pricing = {
      ...defaultPricing,
      "gpt-6.1-terra": { inputPerMillion: 0.5, outputPerMillion: 2 },
      "gpt-6.1-terra-long-context": { inputPerMillion: 4, outputPerMillion: 16 },
    };
    expect(calculateRequestCostsUsd([request("gpt-6.1-terra", 300_000)], pricing)).toBe(1.36);
  });

  it("carries the canonical flat override through dated, compact-date, and provider-prefixed aliases", () => {
    const pricing = { ...defaultPricing, "gpt-6.1-terra": { inputPerMillion: 0.5, outputPerMillion: 2 } };
    for (const model of ["gpt-6.1-terra", "gpt-6.1-terra-2026-10-26", "gpt-6.1-terra-20261026", "copilot/gpt-6.1-terra", "github_copilot/gpt-6.1-terra"]) {
      expect(calculateRequestCostsUsd([request(model, 300_000)], pricing), model).toBe(0.17);
    }
  });

  it("carries the saved canonical flat override through aliases after loadPricingTable", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-pricing-"));
    tempDirs.push(directory);
    const pricingPath = path.join(directory, "pricing.json");
    savePricingTable(pricingPath, { "gpt-6.1-terra": { inputPerMillion: 0.5, outputPerMillion: 2 } });
    const loaded = loadPricingTable(pricingPath);
    for (const model of ["gpt-6.1-terra-2026-10-26", "copilot/gpt-6.1-terra"]) {
      expect(calculateRequestCostsUsd([request(model, 300_000)], loaded), model).toBe(0.17);
    }
  });

  it("keeps alias forms tiered when the user saved a custom long-context card", () => {
    const pricing = {
      ...defaultPricing,
      "gpt-6.1-terra": { inputPerMillion: 0.5, outputPerMillion: 2 },
      "gpt-6.1-terra-long-context": { inputPerMillion: 4, outputPerMillion: 16 },
    };
    expect(calculateRequestCostsUsd([request("gpt-6.1-terra-2026-10-26", 300_000)], pricing)).toBe(1.36);
    expect(calculateRequestCostsUsd([request("copilot/gpt-6.1-terra", 300_000)], pricing)).toBe(1.36);
  });

  it("keeps an exact custom snapshot card flat at long-context sizes", () => {
    const pricing = { ...defaultPricing, "gpt-6.1-terra-2026-10-26": { inputPerMillion: 0.5, outputPerMillion: 2 } };
    expect(calculateRequestCostsUsd([request("gpt-6.1-terra-2026-10-26", 300_000)], pricing)).toBe(0.17);
  });

  it("bills legacy generic cache-write rates for unclassified OpenAI TTL writes", () => {
    const pricing = { "custom-model": { inputPerMillion: 1, cacheCreationInputPerMillion: 2, outputPerMillion: 4 } };
    const result = calculateRequestCosts([{ model: "custom-model", inputTokens: 10_000, cachedInputTokens: 0, cacheCreationInputTokens30m: 2_000, cacheCreationInputTokens12h: 1_000, outputTokens: 1_000, reasoningTokens: 0, requestInputTokens: 10_000 }], pricing);
    expect(result.costUsd).toBe(0.017);
  });
});


describe("Claude snapshot version matching", () => {
  it.each([["claude-opus-4-5@20251101", "claude-opus-4-5"], ["claude-haiku-4-5@20251001", "claude-haiku-4-5"], ["claude-opus-4-6[1m]", "claude-opus-4-6"]])("preserves version before a provider suffix in %s", (model, sourceModel) => {
    expect(resolvePricingForModel(model, defaultPricing).sourceModel).toBe(sourceModel);
  });
  it.each([["claude-opus-4-20250514", 22.5, "claude-opus-4"], ["claude-sonnet-4-20250514", 4.5, "claude-sonnet-4"], ["claude-sonnet-5-20260630", 3, "claude-sonnet-5"]])("keeps %s in its own generation", (model, cost, sourceModel) => {
    expect(calculateCostUsd({ model, inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 100_000, reasoningTokens: 0 }, defaultPricing)).toBe(cost);
    expect(resolvePricingForModel(model, defaultPricing).sourceModel).toBe(sourceModel);
  });
});

describe("Opus 5.6 and Sonnet 5.6 pricing", () => {
  const usage = (model: string) => ({ model, inputTokens: 1_400_000, cachedInputTokens: 200_000, cacheCreationInputTokens: 200_000, cacheCreationInputTokens5m: 100_000, cacheCreationInputTokens1h: 100_000, outputTokens: 300_000, reasoningTokens: 0 });

  it.each([
    ["claude-opus-5-6", 11.34], ["claude-opus-5.6", 11.34], ["claude-opus-5-6-20261215", 11.34], ["anthropic/claude-opus-5.6", 11.34], ["copilot/claude-opus-5.6", 11.34],
    ["claude-sonnet-5-6", 5.67], ["claude-sonnet-5.6", 5.67], ["claude-sonnet-5-6-20261215", 5.67], ["copilot/claude-sonnet-5.6", 5.67],
  ])("prices %s from its own Standard card", (model, cost) => {
    const canonical = model.includes("opus") ? "claude-opus-5-6" : "claude-sonnet-5-6";
    expect(resolvePricingForModel(model, defaultPricing).sourceModel).toBe(canonical);
    expect(calculateCostUsd(usage(model), defaultPricing)).toBe(cost);
    expect(calculateRequestCosts([usage(model)], defaultPricing)).toMatchObject({ requestCoverage: ["exact"], assumptions: [] });
  });

  it("never applies the Google Cloud fast card by itself, nor Opus 5.5 fast or Standard rates", () => {
    for (const model of ["claude-opus-5-6-fast-mode", "claude-opus-5.6-fast-mode", "claude-opus-5-6-20261215-fast-mode", "claude-sonnet-5-6-fast-mode"]) {
      expect(calculateRequestCosts([usage(model)], defaultPricing), model).toMatchObject({ costUsd: undefined, unpricedTokens: 1_700_000, requestCoverage: ["unknown"] });
    }
    const card = defaultPricing["claude-opus-5-6-fast-mode-google-cloud"]!;
    expect(calculateCostUsd(usage("claude-opus-5-6-fast-mode-google-cloud"), defaultPricing)).toBe(22.68);
    // Saving the rates under the recorded id opts in, for dated ids too.
    expect(calculateRequestCosts([usage("claude-opus-5-6-20261215-fast-mode")], { ...defaultPricing, "claude-opus-5-6-fast-mode": card })).toMatchObject({ costUsd: 22.68, requestCoverage: ["override"] });
  });

  it("keeps saved 5.6 rates", () => {
    const pricing = { ...defaultPricing, "claude-opus-5-6": { inputPerMillion: 1, outputPerMillion: 1 } };
    expect(calculateRequestCosts([usage("claude-opus-5-6-20261215")], pricing)).toMatchObject({ costUsd: 1.7, requestCoverage: ["override"] });
    expect(pricingOverrides(pricing)).toEqual({ "claude-opus-5-6": pricing["claude-opus-5-6"] });
  });
});

describe("November model pricing", () => {
  it("prices Astra 6.2 from its own card and applies long-context tiers per request", () => {
    const request = { model: "gpt-6.2-astra", inputTokens: 272_001, cachedInputTokens: 200_000, outputTokens: 10_000, reasoningTokens: 0 };
    expect(calculateCostUsd(request, defaultPricing, 272_001)).toBe(1.912016);
    expect(resolvePricingForModel("copilot/gpt-6.2-astra", defaultPricing).sourceModel).toBe("gpt-6.2-astra");
  });

  it("reports inherited pricing without treating a dated ID for the same model as provisional", () => {
    const request = { inputTokens: 1_000, cachedInputTokens: 0, outputTokens: 100, reasoningTokens: 0 };
    const result = calculateRequestCosts([
      { ...request, model: "gpt-6.1-sol-2026-09-29", requestInputTokens: 1_000 },
      { ...request, model: "gpt-6.9-astra", requestInputTokens: 1_000 },
    ], defaultPricing);
    expect(result.assumptions).toEqual(["inherited_pricing:gpt-6.9-astra:gpt-6.3-astra"]);
  });

  it("prices Fable 5.2 Fast and its one-hour writes", () => {
    expect(calculateCostUsd({
      model: "claude-fable-5-2-fast-mode",
      inputTokens: 100_000, cachedInputTokens: 0, cacheCreationInputTokens: 100_000, cacheCreationInputTokens1h: 100_000,
      outputTokens: 10_000, reasoningTokens: 0,
    }, defaultPricing)).toBe(4);
  });
});

describe("reviewed pricing dataset parity (docs/pricing-data.json)", () => {
  type Rates = Partial<Record<"input" | "cacheRead" | "cacheWrite" | "cacheWrite5m" | "cacheWrite1h" | "cacheWrite30m" | "cacheWrite12h" | "output", number>>;
  type Period = { from: string | null; to: string | null; rates: Rates; longContext?: Rates };
  type Dataset = {
    reviewedAt: string;
    maxAgeDays: number;
    rechecks: Array<{ id: string; on: string }>;
    models: Array<{ id: string; surface: "api" | "github-copilot"; historicalOnly?: boolean; contextThreshold: number | null; periods: Period[] }>;
    workloads: Array<{ id: string; model: string; date: string; requests: Array<Rates & { count: number }>; expectedUsd: number }>;
  };
  const dataset = JSON.parse(fs.readFileSync(new URL("../../../docs/pricing-data.json", import.meta.url), "utf8")) as Dataset;
  const source = (surface: string) => (surface === "github-copilot" ? "copilot" as const : undefined);
  const expectCard = (row: import("@repospend/types").ModelPricing | undefined, rates: Rates, label: string) => {
    expect(row, label).toBeDefined();
    expect([row!.inputPerMillion, row!.cachedInputPerMillion, row!.outputPerMillion], label).toEqual([rates.input, rates.cacheRead, rates.output]);
    if (row!.reasoningOutputPerMillion !== undefined) expect(row!.reasoningOutputPerMillion, label).toBe(rates.output);
    expect([row!.cacheCreationInput5mPerMillion, row!.cacheCreationInput1hPerMillion, row!.cacheCreationInput30mPerMillion, row!.cacheCreationInput12hPerMillion], label)
      .toEqual([rates.cacheWrite5m, rates.cacheWrite1h, rates.cacheWrite30m, rates.cacheWrite12h]);
    const writes = [rates.cacheWrite, rates.cacheWrite5m, rates.cacheWrite1h, rates.cacheWrite30m, rates.cacheWrite12h].filter((rate) => rate !== undefined);
    if (writes.length) expect(writes, label).toContain(row!.cacheCreationInputPerMillion);
    else expect(row!.cacheCreationInputPerMillion, label).toBeUndefined();
  };

  it("matches every bundled card, period and long-context threshold", () => {
    const rules = pricingContextRulesForTest();
    for (const model of dataset.models) {
      for (const period of model.periods) {
        const day = period.from ?? period.to ?? dataset.reviewedAt;
        const table = pricingAtDate(defaultPricing, day, source(model.surface));
        const label = `${model.id}@${day}`;
        expectCard(table[model.id], period.rates, label);
        const rule = rules.find((candidate) => candidate.baseModel === model.id && (!candidate.sourceClient || candidate.sourceClient === source(model.surface)));
        expect(rule?.thresholdInputTokens ?? null, label).toBe(period.longContext ? model.contextThreshold : null);
        if (period.longContext && rule) expectCard(table[rule.longContextModel], period.longContext, `${label} long`);
      }
    }
    // The current default is the reviewed snapshot.
    expect(pricingInfo.updatedAt).toBe(dataset.reviewedAt);
    expect(pricingInfo.maxAgeDays).toBe(dataset.maxAgeDays);
    expect(pricingInfo.rechecks.map(({ id, on }) => ({ id, on }))).toEqual(dataset.rechecks.map(({ id, on }) => ({ id, on })));
  });

  it("marks retired models as historical and never recommends them", () => {
    const historical = dataset.models.filter((model) => model.historicalOnly).map((model) => model.id);
    expect(historical).toEqual(["claude-sonnet-4-5", "claude-sonnet-4"]);
    expect(latestModels.filter((model) => historical.includes(model))).toEqual([]);
  });

  it("prices the shared golden workloads to the same totals as the website calculator", () => {
    for (const workload of dataset.workloads) {
      const surface = dataset.models.find((model) => model.id === workload.model)!.surface;
      const model = surface === "github-copilot" && workload.model.endsWith("-copilot") ? workload.model.replace(/-copilot$/, "") : workload.model;
      const requests = workload.requests.flatMap(({ count, ...r }) => Array.from({ length: count }, () => ({
        model,
        inputTokens: r.input!,
        cachedInputTokens: r.cacheRead ?? 0,
        cacheCreationInputTokens: (r.cacheWrite ?? 0) + (r.cacheWrite5m ?? 0) + (r.cacheWrite1h ?? 0) + (r.cacheWrite30m ?? 0) + (r.cacheWrite12h ?? 0),
        cacheCreationInputTokens5m: r.cacheWrite5m,
        cacheCreationInputTokens1h: r.cacheWrite1h,
        cacheCreationInputTokens30m: r.cacheWrite30m,
        cacheCreationInputTokens12h: r.cacheWrite12h,
        outputTokens: r.output!,
        reasoningTokens: 0,
        requestInputTokens: r.input!,
        timestamp: `${workload.date}T12:00:00Z`,
        sourceClient: source(surface),
      })));
      const result = calculateRequestCosts(requests, defaultPricing, { historical: true });
      expect(result.costUsd, workload.id).toBeCloseTo(workload.expectedUsd, 6);
    }
  });
});

describe("Sonnet 4.5 and Sonnet 4 legacy tier above 200K", () => {
  const cost = (model: string, input: number, extra: Record<string, unknown> = {}, pricing = defaultPricing) =>
    calculateRequestCosts([{ model, inputTokens: input, cachedInputTokens: 0, outputTokens: 10_000, reasoningTokens: 0, requestInputTokens: input, ...extra }], pricing);

  it("reprices the whole request only above 200,000 total input tokens", () => {
    expect(cost("claude-sonnet-4-5", 200_000).costUsd).toBe(0.75);
    expect(cost("claude-sonnet-4-5", 200_001).costUsd).toBeCloseTo(200_001 * 6e-6 + 0.225, 6);
    // Cache reads and writes count toward the size, and each has its own long rate.
    expect(cost("claude-sonnet-4-5", 300_000, { cachedInputTokens: 100_000, cacheCreationInputTokens: 150_000, cacheCreationInputTokens5m: 100_000, cacheCreationInputTokens1h: 50_000 }).costUsd)
      .toBeCloseTo(0.3 + 0.06 + 0.75 + 0.6 + 0.225, 6);
    for (const id of ["claude-sonnet-4-5-20250929", "anthropic/claude-sonnet-4-5", "claude-sonnet-4.5"]) expect(cost(id, 220_000).costUsd, id).toBe(1.545);
  });

  it("covers Sonnet 4 at the same rates, including its dated and prefixed IDs", () => {
    for (const id of ["claude-sonnet-4", "claude-sonnet-4-20250514", "claude-sonnet-4@20250514", "claude-sonnet-4-0", "anthropic/claude-sonnet-4", "anthropic/claude-sonnet-4-20250514", "claude-sonnet-4[1m]"]) {
      expect(cost(id, 200_000).costUsd, id).toBe(0.75);
      expect(cost(id, 200_001).costUsd, id).toBeCloseTo(200_001 * 6e-6 + 0.225, 6);
      expect(cost(id, 300_000, { cachedInputTokens: 100_000, cacheCreationInputTokens: 150_000, cacheCreationInputTokens5m: 100_000, cacheCreationInputTokens1h: 50_000 }).costUsd, id).toBeCloseTo(1.935, 6);
      expect(cost(id, 220_000, { sourceClient: "copilot" }).costUsd, id).toBe(0.81);
    }
    for (const id of ["claude-sonnet-4-5@20250929", "claude-sonnet-4-5[1m]"]) expect(cost(id, 220_000).costUsd, id).toBe(1.545);
    expect(cost("claude-sonnet-4", 220_000, {}, { ...defaultPricing, "claude-sonnet-4": { inputPerMillion: 1, outputPerMillion: 1 } }).costUsd).toBe(0.23);
  });

  it("keeps a version that only borrows a legacy card flat", () => {
    const without46 = Object.fromEntries(Object.entries(defaultPricing).filter(([model]) => model !== "claude-sonnet-4-6"));
    expect(resolvePricingForModel("claude-sonnet-4-6", without46).sourceModel).toBe("claude-sonnet-4-5");
    for (const id of ["claude-sonnet-4-6", "claude-sonnet-4-6-20260217"]) expect(cost(id, 220_000, {}, without46).costUsd, id).toBe(0.81);
    for (const id of ["claude-sonnet-4-1", "claude-sonnet-4-7", "claude-sonnet-4-10"]) expect(cost(id, 220_000).costUsd, id).toBe(0.81);
  });

  it("prices each request by its own size, never by the session total", () => {
    const small = { model: "claude-sonnet-4-5", inputTokens: 150_000, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0, requestInputTokens: 150_000 };
    expect(calculateRequestCosts([small, small, small], defaultPricing).costUsd).toBe(1.35);
    const aggregate = cost("claude-sonnet-4-5", 450_000, { requestInputTokens: undefined, outputTokens: 0 });
    expect(aggregate.costUsd).toBe(1.35);
    expect(aggregate.assumptions).toEqual(["assumed_short_context_rates:claude-sonnet-4-5"]);
  });

  it("leaves other Sonnet versions, GitHub Copilot and the user's own rate alone", () => {
    for (const id of ["claude-sonnet-4-6", "claude-sonnet-4-6-20260217", "claude-sonnet-4-6[1m]", "anthropic/claude-sonnet-4.6"]) expect(cost(id, 220_000).costUsd, id).toBe(0.81);
    expect(cost("claude-sonnet-5-6", 220_000).costUsd).toBe(0.54);
    expect(cost("claude-sonnet-4-5", 220_000, { sourceClient: "copilot" }).costUsd).toBe(0.81);
    expect(cost("claude-sonnet-4-5", 220_000, { sourceClient: "claude" }).costUsd).toBe(1.545);
    expect(cost("claude-sonnet-4-5", 220_000, {}, { ...defaultPricing, "claude-sonnet-4-5": { inputPerMillion: 1, outputPerMillion: 1 } }).costUsd).toBe(0.23);
  });
});

describe("0.2.0 pricing: current default, history, Copilot cards and coverage", () => {
  const req = (model: string, input: number, extra: Record<string, unknown> = {}) => ({ model, inputTokens: input, cachedInputTokens: 0, outputTokens: 10_000, reasoningTokens: 0, requestInputTokens: input, ...extra });

  it("adds GPT-6.3 Astra with the 272K whole-request tier", () => {
    expect(calculateRequestCostsUsd([req("gpt-6.3-astra", 272_000)], defaultPricing)).toBe(2.576);
    expect(calculateRequestCostsUsd([req("gpt-6.3-astra", 272_001)], defaultPricing)).toBe(4.952016);
    expect(resolvePricingForModel("openai/gpt-6.3-astra", defaultPricing).sourceModel).toBe("gpt-6.3-astra");
  });

  it("keeps the reviewed snapshot as the default table and lists scheduled changes", () => {
    expect(defaultPricing["gemini-4-argon"]?.inputPerMillion).toBe(4);
    expect(defaultPricing["gemini-4-neon"]?.cacheCreationInput5mPerMillion).toBeUndefined();
    expect(scheduledPricingChanges.map((change) => `${change.model}@${change.from}`)).toEqual([
      "gemini-4-argon@2027-01-12", "gemini-4-carbon@2027-01-12", "gemini-4-neon@2027-01-12", "gemini-4-hydrogen@2027-01-12",
      "mai-code-2@2027-05-17", "mai-code-2-flash@2027-05-17",
    ]);
    expect(pricingInfo.rechecks[0]?.on).toBe("2027-01-01");
  });

  it("applies Gemini 4 paid cache writes only to direct API requests on or after January 12, 2027", () => {
    const usage = { model: "gemini-4-neon", inputTokens: 100_000, cachedInputTokens: 0, cacheCreationInputTokens: 40_000, outputTokens: 1_000, reasoningTokens: 0, timestamp: "2027-01-12T00:00:00Z" };
    expect(calculateRequestCostsUsd([usage], defaultPricing, { historical: true })).toBe(0.345);
    expect(calculateRequestCostsUsd([{ ...usage, timestamp: "2027-01-11T23:59:59Z" }], defaultPricing, { historical: true })).toBe(0.315);
    expect(calculateRequestCostsUsd([{ ...usage, sourceClient: "copilot" as const }], defaultPricing, { historical: true })).toBe(0.315);
  });

  it("switches current rates to scheduled changes on their start date, except for Copilot, overrides and past requests", () => {
    const usage = { model: "gemini-4-neon", inputTokens: 100_000, cachedInputTokens: 0, cacheCreationInputTokens: 40_000, outputTokens: 1_000, reasoningTokens: 0, timestamp: "2026-12-20T00:00:00Z" };
    const [before, after] = [new Date("2027-01-11T23:59:59Z"), new Date("2027-01-12T00:00:00Z")];
    expect(calculateRequestCostsUsd([usage], defaultPricing, { now: before })).toBe(0.315);
    expect(calculateRequestCostsUsd([usage], defaultPricing, { now: after })).toBe(0.345);
    // A December request keeps December rates in historical mode, whatever today is.
    expect(calculateRequestCostsUsd([usage], defaultPricing, { now: after, historical: true })).toBe(0.315);
    expect(calculateRequestCostsUsd([{ ...usage, sourceClient: "copilot" as const }], defaultPricing, { now: after })).toBe(0.315);
    const custom = { ...defaultPricing, "gemini-4-neon": { inputPerMillion: 1, outputPerMillion: 1 } };
    expect(calculateRequestCostsUsd([usage], custom, { now: after })).toBe(0.101);
    // GitHub Copilot's own dated change does apply, and a clock before the review reads the reviewed snapshot.
    expect(currentPricing(defaultPricing, new Date("2027-05-17T00:00:00Z"), "copilot")["mai-code-2"]?.inputPerMillion).toBe(1);
    expect(currentPricing(defaultPricing, new Date("2026-11-01T00:00:00Z"))["gpt-5.6-sol"]?.inputPerMillion).toBe(5);
    // Settings shows the dated table; saving it back must not turn scheduled rows into custom ones.
    expect(pricingOverrides(currentPricing(custom, after))).toEqual({ "gemini-4-neon": custom["gemini-4-neon"] });
  });

  it("says when the bundled review is overdue, offline", () => {
    expect(overduePricingNotices(pricingInfo, new Date("2026-12-31T12:00:00Z"))).toEqual([]);
    expect(overduePricingNotices(pricingInfo, new Date("2027-01-01T00:00:00Z"))).toEqual([expect.stringContaining("Due for review since 2027-01-01: GitHub Copilot Gemini")]);
    expect(overduePricingNotices({ ...pricingInfo, rechecks: [] }, new Date("2027-02-05T23:00:00Z"))).toEqual([]);
    expect(overduePricingNotices({ ...pricingInfo, rechecks: [] }, new Date("2027-02-06T00:00:00Z"))).toEqual([expect.stringContaining("46 days ago")]);
  });

  it("selects GitHub Copilot cards and thresholds by source without changing direct API rows", () => {
    expect(calculateRequestCostsUsd([req("gpt-5.6-sol", 100_000, { sourceClient: "copilot" })], defaultPricing)).toBe(0.6);
    expect(calculateRequestCostsUsd([req("gpt-5.6-sol", 100_000)], defaultPricing)).toBe(0.8);
    // Copilot GPT-5.6 Luna switches above 200K; direct API above 272K.
    expect(calculateRequestCostsUsd([req("gpt-5.6-luna", 250_000, { sourceClient: "copilot" })], defaultPricing)).toBe(0.118);
    expect(calculateRequestCostsUsd([req("gpt-5.6-luna", 250_000)], defaultPricing)).toBe(0.062);
    expect(calculateRequestCostsUsd([req("copilot/grok-4.7", 200_000)], defaultPricing)).toBe(0.46);
    expect(calculateRequestCostsUsd([req("copilot/grok-4.7", 200_001)], defaultPricing)).toBe(0.920004);
    expect(pricingCoverageForModel("gpt-5.6-sol", defaultPricing, "copilot")).toBe("exact");
    // Settings takes the first rule per base model: it must be the direct API threshold.
    expect(pricingContextRules().find((rule) => rule.baseModel === "gpt-5.6-luna")).toEqual({ baseModel: "gpt-5.6-luna", longContextModel: "gpt-5.6-luna-long-context", thresholdInputTokens: 272_000 });
  });

  it("reprices by request date, keeps user overrides, and flags untimed requests", () => {
    const custom = { ...defaultPricing, "gpt-5.6-sol": { ...defaultPricing["gpt-5.6-sol"]!, inputPerMillion: 7 } };
    expect(pricingAtDate(custom, "2026-11-01")["gpt-5.6-sol"]?.inputPerMillion).toBe(7);
    expect(pricingAtDate(defaultPricing, "2026-11-01")["gpt-5.6-sol"]?.inputPerMillion).toBe(4);
    expect(pricingAtDate(defaultPricing, "not-a-date")).toBe(defaultPricing);
    const result = calculateRequestCosts([
      req("gpt-5.6-sol", 300_000, { timestamp: "2026-11-15T10:00:00Z" }),
      req("gpt-5.6-sol", 300_000),
    ], defaultPricing, { historical: true });
    // Historical promotional long-context card still applies above 272K (not treated as a flat override).
    expect(result.requestCosts[0]).toBeCloseTo(2.7, 9);
    expect(result.requestCosts[1]).toBeCloseTo(3.45, 9);
    expect(result.assumptions).toContain("historical_pricing_untimed");
    expect(result.requestCoverage).toEqual(["exact", "exact"]);
  });

  it("reports precise per-request coverage", () => {
    const custom = { ...defaultPricing, "gpt-6.2-sol": { ...defaultPricing["gpt-6.2-sol"]!, outputPerMillion: 11 } };
    const result = calculateRequestCosts([
      req("gpt-6.2-sol", 1_000),
      req("gpt-6.9-astra", 1_000),
      { ...req("gpt-6.2-astra", 1_000), requestInputTokens: undefined },
      req("not-a-model", 1_000),
      req("claude-sonnet-5-5-20260928", 1_000),
    ], custom);
    expect(result.requestCoverage).toEqual(["override", "inherited", "partial", "unknown", "exact"]);
    expect(pricingCoverageForModel("gpt-6.2-sol", custom)).toBe("override");
    expect(pricingCoverageForModel("gpt-6.9-astra", custom)).toBe("inherited");
    expect(pricingCoverageForModel("not-a-model", custom)).toBe("unknown");
    expect(pricingCoverageForModel("google/gemini-4-neon", custom)).toBe("exact");
  });

  it("prices unsplit Claude cache writes at the 5-minute default and split writes at their own TTL", () => {
    const usage = { model: "claude-fable-5-2", inputTokens: 100_000, cachedInputTokens: 0, cacheCreationInputTokens: 100_000, outputTokens: 0, reasoningTokens: 0 };
    expect(calculateCostUsd(usage, defaultPricing)).toBe(1);
    expect(calculateCostUsd({ ...usage, cacheCreationInputTokens1h: 100_000 }, defaultPricing)).toBe(1.6);
    // OpenAI unsplit writes use the 30-minute default.
    expect(calculateCostUsd({ ...usage, model: "gpt-6.3-astra" }, defaultPricing)).toBe(1);
  });
});

function pricingContextRulesForTest() {
  return pricingContextRules();
}

describe("Gemini Helium", () => {
  const usage = (model: string, timestamp = "2026-12-18T00:00:00Z") => ({ model, inputTokens: 200_000, cachedInputTokens: 100_000, outputTokens: 4_000, reasoningTokens: 6_000, timestamp, sourceClient: "antigravity" as const });
  // 100K input × 1.5 + 100K cached × 0.075 + (4K output + 6K thinking) × 7.5, per 1M tokens.
  const cost = 0.2325;

  it("prices the canonical id, the Antigravity alias and effort variants exactly", () => {
    for (const model of ["gemini-helium", "gemini-4-helium", "Gemini-4-Helium-High", "gemini-4-helium-medium", "gemini-helium-xhigh", "gemini-helium-low", "models/gemini-helium"]) {
      expect(resolvePricingForModel(model, defaultPricing), model).toMatchObject({ sourceModel: "gemini-helium", inherited: false });
      const result = calculateRequestCosts([usage(model)], defaultPricing);
      expect(result.costUsd, model).toBe(cost);
      expect(result.requestCoverage, model).toEqual(["exact"]);
      expect(result.assumptions, model).toEqual([]);
    }
    expect(normalizeAntigravityModel("Gemini 4 Helium (High)")).toBe("gemini-4-helium");
    // Near matches are not Helium.
    for (const model of ["gemini-helium-lite", "gemini-4-helium-max", "gemini-5-helium"]) expect(calculateRequestCosts([usage(model)], defaultPricing).costUsd, model).toBeUndefined();
  });

  it("keeps implicit caching and current rates in historical mode, including after the Gemini 4 change", () => {
    expect(defaultPricing["gemini-helium"]?.cacheCreationInputPerMillion).toBeUndefined();
    expect(scheduledPricingChanges.some((change) => change.model === "gemini-helium")).toBe(false);
    for (const day of ["2026-11-01T00:00:00Z", "2027-01-12T00:00:00Z"]) {
      expect(calculateRequestCosts([usage("gemini-4-helium-high", day)], defaultPricing, { historical: true }).costUsd, day).toBe(cost);
    }
  });

  it("applies a saved canonical override to the alias and lets an alias-specific row win", () => {
    const pricing = { ...defaultPricing, "gemini-helium": { inputPerMillion: 3, cachedInputPerMillion: 0.15, outputPerMillion: 15 } };
    expect(calculateRequestCosts([usage("gemini-4-helium-high")], pricing)).toMatchObject({ costUsd: cost * 2, requestCoverage: ["override"] });
    const aliasRow = { ...pricing, "gemini-4-helium": { inputPerMillion: 1, outputPerMillion: 1 } };
    expect(resolvePricingForModel("gemini-4-helium", aliasRow).sourceModel).toBe("gemini-4-helium");
  });
});
