import { describe, expect, it } from "vitest";
import type { NormalizedUsage, PricingRequest } from "@repospend/types";
import { buildCostAnalysis, buildDashboardSnapshot, commitScanTargets, defaultPricing, filterUsage, groupByDay, groupByHour, priceRequests } from "./index.js";

// A Codex session started Dec 8 that kept working on Dec 11 (the real-data case: a one-day filter missed every Dec 11 request).
const dec8 = request({ timestamp: "2026-12-08T10:00:00.000Z", inputTokens: 100_000 }); // $0.80
const dec11a = request({ timestamp: "2026-12-11T09:00:00.000Z", inputTokens: 200_000, cachedInputTokens: 100_000, outputTokens: 10_000 }); // $1.24
const dec11b = request({ timestamp: "2026-12-11T15:00:00.000Z", inputTokens: 100_000, outputTokens: 1_000 }); // $0.84
const oneDay = { from: "2026-12-11", to: "2026-12-11" };

describe("date filters with request-level timestamps", () => {
  it("keeps requests inside the window from a session that started days earlier", () => {
    const session = withRequests({ id: "long-running", messageCount: 9 }, [dec8, dec11a, dec11b]);
    expect(session.estimatedCostUsd).toBeCloseTo(2.88, 6);

    const [filtered, ...rest] = filterUsage([session], oneDay, defaultPricing);
    expect(rest).toEqual([]);
    // One session identity: same id and real start, totals limited to Dec 11.
    expect(filtered).toMatchObject({ id: "long-running", startedAt: "2026-12-08T10:00:00.000Z", inputTokens: 300_000, cachedInputTokens: 100_000, outputTokens: 11_000, totalTokens: 311_000, messageCount: 9 });
    expect(filtered?.estimatedCostUsd).toBeCloseTo(2.08, 6);
    expect(filtered?.pricingRequests).toEqual([dec11a, dec11b]);

    // The earlier part stays available to a window that ends before Dec 11.
    expect(filterUsage([session], { to: "2026-12-10" }, defaultPricing)[0]).toMatchObject({ totalTokens: 100_000, estimatedCostUsd: 0.8 });
    expect(filterUsage([session], { from: "2026-12-12" }, defaultPricing)).toEqual([]);
  });

  it("reprices a partial session with the caller's pricing table and leaves whole sessions untouched", () => {
    const session = withRequests({}, [dec8, dec11a, dec11b]);
    const userPricing = { ...defaultPricing, "gpt-6.3-astra": { ...defaultPricing["gpt-6.3-astra"]!, inputPerMillion: 16 } };
    expect(filterUsage([session], oneDay, userPricing)[0]?.estimatedCostUsd).toBeCloseTo(3.68, 6);
    expect(filterUsage([session], { from: "2026-12-01", to: "2026-12-11" }, userPricing)[0]).toBe(session);
  });

  it("combines date and model filters on mixed-model sessions", () => {
    const other = request({ model: "gpt-6.2-astra", timestamp: "2026-12-11T12:00:00.000Z", inputTokens: 100_000 });
    const old = request({ model: "gpt-6.2-astra", timestamp: "2026-12-08T12:00:00.000Z", inputTokens: 50_000 });
    const session = withRequests({}, [dec8, old, dec11a, other, dec11b]);
    expect(session.modelUsage).toHaveLength(2);

    const [filtered] = filterUsage([session], { ...oneDay, model: "gpt-6.2-astra" }, defaultPricing);
    expect(filtered).toMatchObject({ model: "gpt-6.2-astra", totalTokens: 100_000, pricingRequests: [other] });
    expect(filtered?.estimatedCostUsd).toBeCloseTo(0.8, 6);
    expect(filtered?.modelUsage).toEqual([expect.objectContaining({ model: "gpt-6.2-astra", requestCount: 1, totalTokens: 100_000 })]);
  });

  it("falls back to the session start when request times are partial or incomplete", () => {
    const untimed = withRequests({ startedAt: "2026-12-08T10:00:00.000Z" }, [dec8, { ...dec11a, timestamp: undefined }]);
    expect(filterUsage([untimed], oneDay, defaultPricing)).toEqual([]);
    expect(filterUsage([untimed], { from: "2026-12-08", to: "2026-12-08" }, defaultPricing)[0]).toBe(untimed);

    // Requests that don't account for every session token can't be split honestly.
    const mismatched = { ...withRequests({}, [dec8, dec11a]), totalTokens: 999_999 };
    expect(filterUsage([mismatched], oneDay, defaultPricing)).toEqual([]);

    const sessionOnly = usage({ startedAt: "2026-12-11T08:00:00.000Z", totalTokens: 10 });
    const undated = usage({ id: "undated", startedAt: undefined, totalTokens: 10 });
    expect(filterUsage([sessionOnly, undated], oneDay, defaultPricing)).toEqual([sessionOnly]);
    expect(filterUsage([undated], {}, defaultPricing)).toEqual([undated]);
  });
});

describe("model filters inside a date window", () => {
  const astraDec8 = request({ timestamp: "2026-12-08T10:00:00.000Z", inputTokens: 100_000 });
  const solDec11 = request({ model: "gpt-6.2-sol", timestamp: "2026-12-11T10:00:00.000Z", inputTokens: 50_000, outputTokens: 1_000 });

  it("drops a session whose selected model ran only outside the window instead of returning an empty row", () => {
    const session = withRequests({ model: "gpt-6.3-astra" }, [astraDec8, solDec11]);
    expect(filterUsage([session], { ...oneDay, model: "gpt-6.3-astra" }, defaultPricing)).toEqual([]);
    // Without a date filter the whole-session model match is unchanged.
    expect(filterUsage([session], { model: "gpt-6.3-astra" }, defaultPricing)[0]).toMatchObject({ totalTokens: 100_000 });
  });

  it("labels a partial slice with a model from its retained requests", () => {
    const session = withRequests({ model: "gpt-6.3-astra" }, [astraDec8, solDec11]);
    const [inWindow] = filterUsage([session], oneDay, defaultPricing);
    expect(inWindow).toMatchObject({ model: "gpt-6.2-sol", totalTokens: 51_000 });
    expect(filterUsage([session], { ...oneDay, model: "gpt-6.2-sol" }, defaultPricing)[0]).toMatchObject({ model: "gpt-6.2-sol", totalTokens: 51_000 });
  });

  it("builds per-model subtotals for a partial slice when the source omitted slices", () => {
    const astraDec11 = request({ timestamp: "2026-12-11T09:00:00.000Z", inputTokens: 100_000 });
    const session = { ...withRequests({ model: "gpt-6.3-astra" }, [astraDec8, astraDec11, solDec11]), modelUsage: undefined };
    const [filtered] = filterUsage([session], oneDay, defaultPricing);
    expect(filtered?.model).toBe("gpt-6.3-astra");
    expect(filtered?.modelUsage?.map((entry) => [entry.model, entry.requestCount, entry.totalTokens])).toEqual([
      ["gpt-6.3-astra", 1, 100_000],
      ["gpt-6.2-sol", 1, 51_000],
    ]);
    const [solOnly] = filterUsage([session], { ...oneDay, model: "gpt-6.2-sol" }, defaultPricing);
    expect(solOnly).toMatchObject({ model: "gpt-6.2-sol", totalTokens: 51_000 });
    expect(solOnly?.estimatedCostUsd).toBeCloseTo(solOnly?.modelUsage?.[0]?.estimatedCostUsd ?? Number.NaN, 6);
  });
});

describe("day and hour grouping across days", () => {
  it("splits a session's tokens and cost by request day and hour", () => {
    const session = withRequests({ messageCount: 9 }, [dec8, dec11a, dec11b]);
    const days = groupByDay([session], defaultPricing);
    expect(days.map((day) => [day.id, day.totalTokens, day.sessionCount, day.messageCount]).sort()).toEqual([
      ["2026-12-08", 100_000, 1, 9],
      ["2026-12-11", 311_000, 1, 0],
    ]);
    const byId = new Map(days.map((day) => [day.id, day]));
    expect(byId.get("2026-12-08")?.estimatedCostUsd).toBeCloseTo(0.8, 6);
    expect(byId.get("2026-12-11")?.estimatedCostUsd).toBeCloseTo(2.08, 6);
    expect(groupByHour([session], defaultPricing).map((hour) => hour.id).sort()).toEqual(["2026-12-08T10:00:00.000Z", "2026-12-11T09:00:00.000Z", "2026-12-11T15:00:00.000Z"]);
    expect(groupByDay([usage({ startedAt: "2026-12-09T23:00:00.000Z", totalTokens: 5 })])[0]?.id).toBe("2026-12-09");
  });

  it("builds a one-day dashboard from the in-window requests only", () => {
    const session = withRequests({}, [dec8, dec11a, dec11b]);
    const snapshot = buildDashboardSnapshot({ sources: [], sourceStats: [], sessions: [session], filters: oneDay, pricing: defaultPricing });
    expect(snapshot.sessions).toHaveLength(1);
    expect(snapshot.sessions[0]?.pricingRequests).toBeUndefined();
    expect(snapshot.summary.totalTokens).toBe(311_000);
    expect(snapshot.summary.estimatedCostUsd).toBeCloseTo(2.08, 6);
    expect(snapshot.days.map((day) => day.id)).toEqual(["2026-12-11"]);
    expect(snapshot.hours.map((hour) => hour.id).sort()).toEqual(["2026-12-11T09:00:00.000Z", "2026-12-11T15:00:00.000Z"]);
  });
});

describe("weekly comparisons and commit windows", () => {
  it("counts weekly spend from sessions that started before the two-week lookback", () => {
    const weekEndMs = Date.parse("2026-12-12T23:59:59.999Z");
    const session = withRequests({ startedAt: "2026-11-20T10:00:00.000Z" }, [
      request({ timestamp: "2026-11-20T10:00:00.000Z", inputTokens: 500_000, requestInputTokens: 100_000 }),
      request({ timestamp: "2026-12-03T10:00:00.000Z", inputTokens: 100_000 }),
      request({ timestamp: "2026-12-11T10:00:00.000Z", inputTokens: 200_000, requestInputTokens: 100_000 }),
    ]);
    const weeklySessions = filterUsage([session], { from: new Date(weekEndMs - 14 * 86_400_000).toISOString(), to: new Date(weekEndMs).toISOString() }, defaultPricing);
    const analysis = buildCostAnalysis({ sessions: weeklySessions, weeklySessions, pricing: defaultPricing, weekEndMs, now: new Date(weekEndMs) });
    expect(analysis.weekly.previous.knownCostUsd).toBeCloseTo(0.8, 6);
    expect(analysis.weekly.current.knownCostUsd).toBeCloseTo(1.6, 6);
    expect(analysis.weekly.undatedRequests).toBe(0);

    // Git reads cover the sliced requests, not the session's original start.
    expect(commitScanTargets(weeklySessions).sinceMs).toBe(Date.parse("2026-12-03T10:00:00.000Z"));
  });
});

function request(overrides: Partial<PricingRequest> = {}): PricingRequest {
  return { model: "gpt-6.3-astra", inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0, requestInputTokens: overrides.inputTokens ?? 0, sourceClient: "codex", ...overrides };
}

/** A session built the way request-level adapters build one: totals, slices and cost all come from the requests. */
function withRequests(overrides: Partial<NormalizedUsage>, requests: PricingRequest[]): NormalizedUsage {
  const priced = priceRequests(requests, defaultPricing);
  const sum = (key: "inputTokens" | "cachedInputTokens" | "outputTokens" | "reasoningTokens") => requests.reduce((total, entry) => total + entry[key], 0);
  const inputTokens = sum("inputTokens");
  const outputTokens = sum("outputTokens");
  const reasoningTokens = sum("reasoningTokens");
  return usage({
    startedAt: requests[0]?.timestamp,
    inputTokens,
    cachedInputTokens: sum("cachedInputTokens"),
    outputTokens,
    reasoningTokens,
    reasoningOutputTokens: reasoningTokens,
    totalTokens: inputTokens + outputTokens + reasoningTokens,
    modelUsage: priced.modelUsage && priced.modelUsage.length > 1 ? priced.modelUsage : undefined,
    pricingRequests: requests,
    estimatedCostUsd: priced.costUsd,
    ...overrides,
  });
}

function usage(overrides: Partial<NormalizedUsage>): NormalizedUsage {
  return {
    id: "id",
    sourceClient: "codex",
    sourceApp: "Codex CLI",
    sourceAppRaw: "codex",
    sourcePath: "/tmp/source",
    repoRoot: "/tmp/repo",
    repoName: "repo",
    cwd: "/tmp/repo",
    startedAt: "2026-12-10T10:00:00.000Z",
    model: "gpt-6.3-astra",
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    reasoningOutputTokens: 0,
    totalTokens: 0,
    messageCount: 1,
    warnings: [],
    ...overrides,
  } as NormalizedUsage;
}
