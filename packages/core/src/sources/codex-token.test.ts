import { describe, expect, it } from "vitest";
import { aggregateTokens, tokenCollector } from "./codex-token.js";

describe("Codex token normalization", () => {
  it("uses final cumulative snapshots instead of summing them", () => {
    const aggregation = aggregateTokens([
      tokenCount(100, 20, 40, 10, 150),
      tokenCount(200, 50, 80, 20, 300),
    ]);

    expect(aggregation.inputTokens).toBe(200);
    expect(aggregation.cachedInputTokens).toBe(50);
    expect(aggregation.outputTokens).toBe(60);
    expect(aggregation.reasoningTokens).toBe(20);
    expect(aggregation.totalTokens).toBe(300);
    expect(aggregation.tokenAggregationMethod).toBe("final_snapshot");
    expect(aggregation.tokenConfidence).toBe("high");
  });

  it("ignores direct usage when cumulative snapshots exist", () => {
    const aggregation = aggregateTokens([
      tokenCount(200, 50, 80, 20, 300),
      { usage: { input_tokens: 10_000, output_tokens: 10_000, total_tokens: 20_000 } },
    ]);

    expect(aggregation.totalTokens).toBe(300);
    expect(aggregation.warnings).toContain("token_direct_usage_ignored_after_cumulative_snapshot");
  });

  it("sums direct usage when there are no cumulative snapshots", () => {
    const aggregation = aggregateTokens([
      { usage: { input_tokens: 100, output_tokens: 30, total_tokens: 130 } },
      { usage: { input_tokens: 50, output_tokens: 20, total_tokens: 70 } },
    ]);

    expect(aggregation.inputTokens).toBe(150);
    expect(aggregation.outputTokens).toBe(50);
    expect(aggregation.totalTokens).toBe(200);
    expect(aggregation.tokenAggregationMethod).toBe("delta_sum");
    expect(aggregation.tokenConfidence).toBe("high");
  });

  it("sums per-turn last_token_usage instead of using max of total_token_usage", () => {
    const aggregation = aggregateTokens([
      lastAndTotal({ input: 100, cached: 20, output: 40, reasoning: 10, total: 150 }, { input: 100, cached: 20, output: 40, reasoning: 10, total: 150 }),
      lastAndTotal({ input: 80, cached: 50, output: 30, reasoning: 5, total: 115 }, { input: 180, cached: 70, output: 70, reasoning: 15, total: 265 }),
      // Compaction: total snapshot resets, last shows just this turn's billed tokens.
      lastAndTotal({ input: 90, cached: 10, output: 25, reasoning: 5, total: 120 }, { input: 90, cached: 10, output: 25, reasoning: 5, total: 120 }),
    ]);

    // Per-turn sums: input = 270, cached = 80, output = 95 (40+30+25), reasoning = 20 (10+5+5).
    expect(aggregation.inputTokens).toBe(270);
    expect(aggregation.cachedInputTokens).toBe(80);
    expect(aggregation.outputTokens).toBe(95);
    expect(aggregation.reasoningTokens).toBe(20);
    expect(aggregation.tokenAggregationMethod).toBe("delta_sum");
    expect(aggregation.tokenConfidence).toBe("high");
  });

  it("does not add cached input a second time when total tokens are absent", () => {
    const aggregation = aggregateTokens([
      { usage: { input_tokens: 100, cached_input_tokens: 25, output_tokens: 30 } },
      { usage: { input_tokens: 50, cached_input_tokens: 10, output_tokens: 20 } },
    ]);

    expect(aggregation.inputTokens).toBe(150);
    expect(aggregation.cachedInputTokens).toBe(35);
    expect(aggregation.outputTokens).toBe(50);
    expect(aggregation.totalTokens).toBe(200);
  });

  it("skips duplicate last_token_usage rows when cumulative totals did not advance", () => {
    const aggregation = aggregateTokens([
      lastAndTotal({ input: 100, cached: 20, output: 40, reasoning: 10, total: 150 }, { input: 100, cached: 20, output: 40, reasoning: 10, total: 150 }),
      lastAndTotal({ input: 100, cached: 20, output: 40, reasoning: 10, total: 150 }, { input: 100, cached: 20, output: 40, reasoning: 10, total: 150 }),
      lastAndTotal({ input: 50, cached: 10, output: 20, reasoning: 5, total: 75 }, { input: 150, cached: 30, output: 60, reasoning: 15, total: 225 }),
    ]);

    expect(aggregation.inputTokens).toBe(150);
    expect(aggregation.cachedInputTokens).toBe(30);
    expect(aggregation.outputTokens).toBe(60);
    expect(aggregation.reasoningTokens).toBe(15);
    expect(aggregation.warnings).toContain("duplicate_or_stale_token_snapshots_skipped");
  });

  it("keeps post-compaction last_token_usage when cumulative totals reset hard", () => {
    const aggregation = aggregateTokens([
      lastAndTotal({ input: 100, cached: 20, output: 40, reasoning: 10, total: 150 }, { input: 1_000, cached: 900, output: 100, reasoning: 20, total: 1_120 }),
      lastAndTotal({ input: 30, cached: 5, output: 10, reasoning: 2, total: 42 }, { input: 30, cached: 5, output: 10, reasoning: 2, total: 42 }),
    ]);

    expect(aggregation.inputTokens).toBe(130);
    expect(aggregation.cachedInputTokens).toBe(25);
    expect(aggregation.outputTokens).toBe(50);
    expect(aggregation.reasoningTokens).toBe(12);
  });

  it("normalizes the nested OpenAI usage shape with cache writes inside input_tokens_details", () => {
    const aggregation = aggregateTokens([
      {
        usage: {
          input_tokens: 15_000,
          input_tokens_details: { cached_tokens: 12_000, cache_write_tokens: 3_000 },
          output_tokens: 1_000,
          total_tokens: 16_000,
        },
      },
    ]);

    expect(aggregation.inputTokens).toBe(15_000);
    expect(aggregation.cachedInputTokens).toBe(12_000);
    expect(aggregation.cacheCreationInputTokens).toBe(3_000);
    expect(aggregation.outputTokens).toBe(1_000);
    expect(aggregation.requestUsages).toEqual([
      expect.objectContaining({ inputTokens: 15_000, cachedInputTokens: 12_000, cacheCreationInputTokens: 3_000, requestInputTokens: 15_000 }),
    ]);
  });

  it("extracts 30-minute and 12-hour cache-write splits from ttl details", () => {
    const usage = {
      input_tokens: 20_000,
      cached_input_tokens: 5_000,
      input_tokens_details: {
        cache_write_tokens: 4_000,
        cache_write_tokens_details: { ttl_30m_tokens: 3_000, ttl_12h_tokens: 1_000 },
      },
      output_tokens: 500,
      total_tokens: 20_500,
    };
    const aggregation = aggregateTokens([{ usage }, { usage: { input_tokens: 5_000, cache_write_tokens_details: { ttl_30m_tokens: 1_000 }, output_tokens: 100, total_tokens: 5_100 } }]);

    expect(aggregation.cacheCreationInputTokens).toBe(5_000);
    expect(aggregation.cacheCreationInputTokens30m).toBe(4_000);
    expect(aggregation.cacheCreationInputTokens12h).toBe(1_000);
  });

  it("carries the active record model into per-request usage slices", () => {
    const astra = { type: "response", usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110 } };
    const sol = { type: "response", usage: { input_tokens: 50, output_tokens: 5, total_tokens: 55 } };
    const models = new Map<unknown, string>([[astra, "gpt-6-astra"], [sol, "gpt-6-sol"]]);

    const aggregation = aggregateTokens([astra, sol], (record) => models.get(record));

    expect(aggregation.requestUsages.map((usage) => usage.model)).toEqual(["gpt-6-astra", "gpt-6-sol"]);
    expect(aggregation.requestUsages.map((usage) => usage.requestInputTokens)).toEqual([100, 50]);
  });

  it("marks cumulative-session request slices as unknown size with no record model", () => {
    const aggregation = aggregateTokens([tokenCount(100, 20, 40, 10, 150), tokenCount(200, 50, 80, 20, 300)]);

    expect(aggregation.requestUsages).toHaveLength(1);
    expect(aggregation.requestUsages[0]).toMatchObject({ inputTokens: 200, requestInputTokens: undefined, model: undefined });
  });
});

function tokenCount(input: number, cached: number, outputWithReasoning: number, reasoning: number, total: number) {
  return {
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          input_tokens: input,
          cached_input_tokens: cached,
          output_tokens: outputWithReasoning,
          reasoning_output_tokens: reasoning,
          total_tokens: total,
        },
      },
    },
  };
}

type UsageInput = { input: number; cached: number; output: number; reasoning: number; total: number };
function lastAndTotal(last: UsageInput, total: UsageInput) {
  const toBlock = (u: UsageInput) => ({
    input_tokens: u.input,
    cached_input_tokens: u.cached,
    output_tokens: u.output + u.reasoning,
    reasoning_output_tokens: u.reasoning,
    total_tokens: u.total,
  });
  return {
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        last_token_usage: toBlock(last),
        total_token_usage: toBlock(total),
      },
    },
  };
}

it("keeps per-request model attribution when cumulative-only checkpoints surround a reset", () => {
  const aggregation = aggregateTokens([
    tokenCount(100, 20, 40, 0, 140),
    lastAndTotal({ input: 100, cached: 20, output: 40, reasoning: 0, total: 140 }, { input: 100, cached: 20, output: 40, reasoning: 0, total: 140 }),
    lastAndTotal({ input: 30, cached: 0, output: 10, reasoning: 0, total: 40 }, { input: 30, cached: 0, output: 10, reasoning: 0, total: 40 }),
    tokenCount(30, 0, 10, 0, 40),
  ], (record) => typeof record === "object" && record ? "gpt-6.2-sol" : undefined);

  expect(aggregation.totalTokens).toBe(180);
  expect(aggregation.requestUsages.map(({ model, requestInputTokens }) => [model, requestInputTokens]))
    .toEqual([["gpt-6.2-sol", 100], ["gpt-6.2-sol", 30]]);
});

it("counts each Codex response once when the rollout also emits a token-count delta", () => {
  const first = { input_tokens: 100, cached_input_tokens: 20, output_tokens: 40, reasoning_output_tokens: 0, total_tokens: 140 };
  const second = { input_tokens: 60, cached_input_tokens: 10, output_tokens: 20, reasoning_output_tokens: 0, total_tokens: 80 };
  const record = (id: string, usage: typeof first, thread: typeof first) => ({
    type: "token_usage_record",
    payload: { response_id: id, usage, thread_token_usage: thread },
  });
  const firstRecord = record("response-first", first, first);
  const aggregation = aggregateTokens([
    firstRecord,
    { type: "event_msg", payload: { type: "token_count", info: { last_token_usage: first, total_token_usage: first } } },
    firstRecord,
    record("response-second", second, {
      input_tokens: 160, cached_input_tokens: 30, output_tokens: 60, reasoning_output_tokens: 0, total_tokens: 220,
    }),
  ]);

  expect(aggregation.totalTokens).toBe(220);
  expect(aggregation.requestUsages.map(usage => usage.requestInputTokens)).toEqual([100, 60]);
});

it.each([true, false])("matches legacy deltas across record order even without a response ID (record first: %s)", (recordFirst) => {
  const usage = { input_tokens: 100, cached_input_tokens: 20, output_tokens: 40, reasoning_output_tokens: 0, total_tokens: 140 };
  const ledger = { type: "token_usage_record", payload: { usage, thread_token_usage: usage } };
  const legacy = { type: "event_msg", payload: { type: "token_count", info: { last_token_usage: usage, total_token_usage: usage } } };
  const distinctLedger = { type: "token_usage_record", payload: {
    response_id: "another-response",
    usage: { input_tokens: 50, output_tokens: 10, total_tokens: 60 },
    thread_token_usage: { input_tokens: 150, cached_input_tokens: 20, output_tokens: 50, total_tokens: 200 },
  } };
  const records = recordFirst ? [ledger, distinctLedger, legacy] : [legacy, distinctLedger, ledger];

  expect(aggregateTokens(records).totalTokens).toBe(200);
});

describe("Codex cross-format duplicate requests with offset thread totals", () => {
  const usage = { input_tokens: 273411, cached_input_tokens: 7040, output_tokens: 654, reasoning_output_tokens: 60, total_tokens: 274065 };
  const nextUsage = { input_tokens: 274200, cached_input_tokens: 273000, output_tokens: 300, reasoning_output_tokens: 20, total_tokens: 274500 };
  const at = (offsetMs: number) => new Date(Date.parse("2026-12-11T11:41:26.165Z") + offsetMs).toISOString();
  const thread = (total: number) => ({ input_tokens: total - 1000, cached_input_tokens: 0, output_tokens: 1000, reasoning_output_tokens: 0, total_tokens: total });
  const response = (offsetMs: number, u: typeof usage, threadTotal: number, responseId?: string) => ({
    timestamp: at(offsetMs),
    type: "token_usage_record",
    payload: { ...(responseId ? { response_id: responseId } : {}), usage: u, thread_token_usage: thread(threadTotal) },
  });
  const legacy = (offsetMs: number, u: typeof usage, threadTotal: number) => ({
    timestamp: at(offsetMs),
    type: "event_msg",
    payload: { type: "token_count", info: { last_token_usage: u, total_token_usage: thread(threadTotal) } },
  });

  it("counts each request once when the legacy delta trails the response record with an offset thread total", () => {
    const aggregation = aggregateTokens([
      response(0, usage, 92506681, "resp-1"),
      legacy(1291, usage, 92053618),
      response(14000, nextUsage, 92506681 + 274500, "resp-2"),
      legacy(15291, nextUsage, 92053618 + 274500),
    ]);

    expect(aggregation.totalTokens).toBe(274065 + 274500);
    expect(aggregation.requestUsages).toHaveLength(2);
    expect(aggregation.warnings).toContain("duplicate_or_stale_token_snapshots_skipped");
  });

  it("keeps the direct response model when the legacy delta comes first", () => {
    const first = legacy(-1291, usage, 92053618);
    const aggregation = aggregateTokens([first, response(0, usage, 92506681, "resp-1")], (record) => record === first ? "gpt-6.2-astra" : "gpt-6.3-astra");

    expect(aggregation.requestUsages.map(({ model, requestInputTokens }) => [model, requestInputTokens])).toEqual([["gpt-6.3-astra", 273411]]);
  });

  it("dedupes rebroadcast legacy and ID-less response records", () => {
    const aggregation = aggregateTokens([
      response(0, usage, 92506681),
      legacy(1291, usage, 92053618),
      response(1500, usage, 92506681),
      legacy(1800, usage, 92053618),
    ]);

    expect(aggregation.totalTokens).toBe(274065);
  });

  it("matches identical legitimate requests one-to-one", () => {
    const aggregation = aggregateTokens([
      response(0, usage, 92506681, "resp-1"),
      legacy(1291, usage, 92053618),
      response(3000, usage, 92506681 + 274065, "resp-2"),
      legacy(4291, usage, 92053618 + 274065),
      legacy(6000, usage, 92053618 + 2 * 274065),
    ]);

    expect(aggregation.totalTokens).toBe(3 * 274065);
    expect(aggregation.requestUsages).toHaveLength(3);
  });

  it("does not pair records that are far apart, untimed, or differ in request usage", () => {
    const far = aggregateTokens([response(0, usage, 92506681, "resp-1"), legacy(60_000, usage, 92053618)]);
    const untimed = aggregateTokens([
      { ...response(0, usage, 92506681, "resp-1"), timestamp: undefined },
      { ...legacy(1291, usage, 92053618), timestamp: undefined },
    ]);
    const different = aggregateTokens([response(0, usage, 92506681, "resp-1"), legacy(1291, { ...usage, output_tokens: 655, total_tokens: 274066 }, 92053618)]);

    expect(far.totalTokens).toBe(2 * 274065);
    expect(untimed.totalTokens).toBe(2 * 274065);
    expect(different.totalTokens).toBe(274065 + 274066);
  });

  it("keeps post-compaction legacy deltas whose cumulative total resets", () => {
    const aggregation = aggregateTokens([
      response(0, usage, 92506681, "resp-1"),
      legacy(1291, usage, 92053618),
      legacy(20_000, nextUsage, 274500),
    ]);

    expect(aggregation.totalTokens).toBe(274065 + 274500);
  });
});

describe("Codex delayed cross-format duplicates in long tasks", () => {
  const usage = { input_tokens: 235700, cached_input_tokens: 235520, output_tokens: 77, reasoning_output_tokens: 0, total_tokens: 235777 };
  const nextUsage = { input_tokens: 236100, cached_input_tokens: 235776, output_tokens: 140, reasoning_output_tokens: 12, total_tokens: 236240 };
  const at = (offsetMs: number) => new Date(Date.parse("2026-12-10T15:21:51.697Z") + offsetMs).toISOString();
  const totals = (total: number) => ({ input_tokens: total - 1000, cached_input_tokens: 0, output_tokens: 1000, reasoning_output_tokens: 0, total_tokens: total });
  const response = (offsetMs: number, u: typeof usage, threadTotal: number) => ({
    timestamp: at(offsetMs), type: "token_usage_record", payload: { usage: u, thread_token_usage: totals(threadTotal) },
  });
  const legacy = (offsetMs: number, u: typeof usage, legacyTotal: number) => ({
    timestamp: at(offsetMs), type: "event_msg", payload: { type: "token_count", info: { last_token_usage: u, total_token_usage: totals(legacyTotal) } },
  });
  const thread = 97149868;
  const legacyTotal = 96693906;

  it("pairs strictly adjacent delayed legacy deltas when another adjacent pair confirms the offset", () => {
    const aggregation = aggregateTokens([
      response(0, usage, thread),
      legacy(47854, usage, legacyTotal),
      response(60_000, nextUsage, thread + 236240),
      legacy(70_010, nextUsage, legacyTotal + 236240),
    ]);

    expect(aggregation.totalTokens).toBe(235777 + 236240);
    expect(aggregation.requestUsages).toHaveLength(2);
  });

  it("keeps legitimate repeated identical requests and legacy-only repeats", () => {
    const aggregation = aggregateTokens([
      response(0, usage, thread),
      legacy(30_000, usage, legacyTotal),
      response(40_000, usage, thread + 235777),
      legacy(75_000, usage, legacyTotal + 235777),
      legacy(90_000, usage, legacyTotal + 2 * 235777),
    ]);

    expect(aggregation.totalTokens).toBe(3 * 235777);
  });

  it("does not pair delayed records without a confirmed offset, adjacency, or within the delay cap", () => {
    const unconfirmed = aggregateTokens([response(0, usage, thread), legacy(47854, usage, legacyTotal)]);
    const inconsistent = aggregateTokens([
      response(0, usage, thread),
      legacy(47854, usage, legacyTotal),
      response(60_000, nextUsage, thread + 236240),
      legacy(80_000, nextUsage, legacyTotal + 236240 + 5),
    ]);
    const notAdjacent = aggregateTokens([
      response(0, usage, thread),
      response(10_000, nextUsage, thread + 236240),
      legacy(47854, usage, legacyTotal),
      legacy(60_000, nextUsage, legacyTotal + 236240 + 235777),
    ]);
    const tooLate = aggregateTokens([
      response(0, usage, thread),
      legacy(200_000, usage, legacyTotal),
      response(210_000, nextUsage, thread + 236240),
      legacy(220_000, nextUsage, legacyTotal + 236240),
    ]);

    expect(unconfirmed.totalTokens).toBe(2 * 235777);
    expect(inconsistent.totalTokens).toBe(2 * 235777 + 2 * 236240);
    expect(notAdjacent.totalTokens).toBe(2 * 235777 + 2 * 236240);
    expect(tooLate.totalTokens).toBe(2 * 235777 + 236240);
  });
});

describe("Codex cross-format pairing respects established offsets", () => {
  const block = (input: number, output: number) => ({ input_tokens: input, cached_input_tokens: 0, output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + output });
  const u = block(5000, 100);
  const v = block(7000, 200);
  const w = block(9000, 300);
  const at = (ms: number) => new Date(Date.parse("2026-12-12T09:00:00.000Z") + ms).toISOString();
  const totals = (total: number) => ({ input_tokens: total - 1000, cached_input_tokens: 0, output_tokens: 1000, reasoning_output_tokens: 0, total_tokens: total });
  const response = (ms: number, usage: typeof u, thread: number, id: string) => ({ timestamp: at(ms), type: "token_usage_record", payload: { response_id: id, usage, thread_token_usage: totals(thread) } });
  const legacy = (ms: number, usage: typeof u, total: number) => ({ timestamp: at(ms), type: "event_msg", payload: { type: "token_count", info: { last_token_usage: usage, total_token_usage: totals(total) } } });
  const X = 453063;
  const T = 10_000_000;

  it("keeps separate identical requests recorded once in each format when their offset conflicts", () => {
    // R1/L1 aligned; legacy-only B and response-only A share buckets within 10s; later pairs stay consistent.
    const aggregation = aggregateTokens([
      response(0, w, T, "r1"),
      legacy(500, w, T - X),
      legacy(2000, u, T - X + 5100),
      response(3000, v, T + 7200, "r2"),
      legacy(3500, v, T - X + 5100 + 7200),
      response(5000, u, T + 7200 + 5100, "ra"),
      response(6000, w, T + 7200 + 5100 + 9300, "r3"),
      legacy(6500, w, T - X + 5100 + 7200 + 9300),
    ]);

    expect(aggregation.totalTokens).toBe(9300 + 5100 + 7200 + 5100 + 9300);
    expect(aggregation.requestUsages).toHaveLength(5);
  });

  it("does not let repeated accidental offsets override surrounding aligned pairs", () => {
    const aggregation = aggregateTokens([
      response(0, u, T, "1"), legacy(100, u, T),
      response(200, u, T + 5100, "2"), legacy(300, u, T + 10200),
      response(400, u, T + 15300, "4"), legacy(500, u, T + 15300),
      response(600, u, T + 20400, "5"), legacy(700, u, T + 25500),
      response(800, u, T + 30600, "7"), legacy(900, u, T + 30600),
    ]);
    expect(aggregation.totalTokens).toBe(7 * 5100);
    expect(aggregation.requestUsages).toHaveLength(7);
  });

  it("still pairs nearby duplicates after a legacy counter reset", () => {
    const aggregation = aggregateTokens([
      response(0, w, T, "r1"),
      legacy(500, w, T - X),
      response(3000, v, T + 7200, "r2"),
      legacy(3500, v, 7200),
    ]);

    expect(aggregation.totalTokens).toBe(9300 + 7200);
  });
});

it("divides a cumulative total only where the provider or model changed, by its recorded growth", () => {
  const aggregate = (steps: Array<[number, string | undefined]>) => {
    const collector = tokenCollector();
    for (const [total, provider] of steps) collector.add(tokenCount(total, total / 2, total / 10, 0, total + total / 10), "gpt-6.2-sol", provider);
    return collector.finish();
  };
  const shares = (steps: Array<[number, string | undefined]>) => aggregate(steps).requestUsages.map((usage) => [usage.provider, usage.inputTokens, usage.cachedInputTokens, usage.outputTokens]);
  expect(shares([[100, "ollama"], [200, "ollama"]])).toEqual([["ollama", 200, 100, 20]]);
  expect(shares([[100, "ollama"], [200, "ollama"], [500, "openai"]])).toEqual([["ollama", 200, 100, 20], ["openai", 300, 150, 30]]);
  // A repeated total adds nothing for the new provider.
  expect(shares([[100, "ollama"], [100, "openai"]])).toEqual([["ollama", 100, 50, 10]]);
  // A counter that restarts can only show growth up to the highest total. Nothing is counted twice or below zero.
  expect(shares([[400, "ollama"], [100, "openai"], [600, "openai"]])).toEqual([["openai", 600, 300, 60]]);
  const mixed = aggregate([[100, "ollama"], [500, "openai"]]);
  expect(mixed).toMatchObject({ inputTokens: 500, totalTokens: 550, tokenAggregationMethod: "final_snapshot" });
  expect(mixed.requestUsages.reduce((sum, usage) => sum + usage.totalTokens, 0)).toBe(550);
  expect(mixed.requestUsages.every((usage) => usage.model === "gpt-6.2-sol" && usage.requestInputTokens === undefined)).toBe(true);
  const models = (steps: Array<[number, string | undefined, string | undefined]>) => {
    const collector = tokenCollector();
    for (const [total, model, provider] of steps) collector.add(tokenCount(total, 0, 0, 0, total), model, provider);
    return collector.finish().requestUsages.map((usage) => [usage.model, usage.provider, usage.inputTokens]);
  };
  expect(models([[100, "a", "ollama"], [300, "b", "openai"], [600, "c", "openai"]])).toEqual([["a", "ollama", 100], ["b", "openai", 200], ["c", "openai", 300]]);
  expect(models([[100, "a", "openai"], [300, "b", "openai"]])).toEqual([["a", "openai", 100], ["b", "openai", 200]]);
  // One undivided total leaves the model to the session, also when the first totals came before any declaration.
  expect(models([[100, undefined, undefined], [300, "a", "openai"]])).toEqual([[undefined, "openai", 300]]);
});
