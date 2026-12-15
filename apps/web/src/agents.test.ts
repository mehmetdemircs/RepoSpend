import { expect, it } from "vitest";
import { agentRows, previousWindow } from "./agents";
import type { Session } from "./app-types";

it("uses client totals, weighted cache share and priced-only percentiles", () => {
  const first = {
    sourceClient: "codex",
    repoRoot: "r",
    totalTokens: 100,
    inputTokens: 100,
    cachedInputTokens: 90,
    estimatedCostUsd: 3,
  } as Session;
  const second = {
    ...first,
    inputTokens: 900,
    cachedInputTokens: 10,
    totalTokens: 900,
    estimatedCostUsd: 1,
  };
  const rows = agentRows([
    first,
    second,
    {
      ...first,
      estimatedCostUsd: undefined,
      inputTokens: 0,
      cachedInputTokens: 0,
    },
    { ...first, sourceClient: "claude", estimatedCostUsd: undefined },
  ]);
  expect(rows[0]).toMatchObject({
    total: 1100,
    cache: "10.0%",
    priced: 2,
    cost: 4,
    median: 2,
    p90: 3,
  });
  expect(rows[1]?.cost).toBeUndefined();
});
it("compares equal inclusive windows and caps partial dates at the observation", () => {
  const now = Date.parse("2026-01-02T11:59:59.999Z");
  expect(previousWindow("2026-01-02", "2026-01-02", now)).toEqual({
    from: "2026-01-01T12:00:00.000Z",
    to: "2026-01-01T23:59:59.999Z",
  });
  expect(previousWindow("", "", now)).toBeUndefined();
  expect(previousWindow("2026-01-03", "2026-01-03", now)).toBeUndefined();
});
