import { expect, it } from "vitest";
import type { NormalizedUsage, PricingRequest, ToolSignals } from "@repospend/types";
import { attachSignals, claudeSignalRecord, efficiency, fingerprintClaudeSignals } from "./efficiency.js";

it("counts repeated reads across clients, drops and distinct retries without exposing paths", () => {
  const timestamp = "2026-12-12T11:00:00Z";
  const first: PricingRequest = {
    model: "m",
    timestamp,
    inputTokens: 2000,
    cachedInputTokens: 1100,
    outputTokens: 10,
    reasoningTokens: 0,
  };
  const second: PricingRequest = {
    ...first,
    timestamp: "2026-12-12T11:03:00Z",
    cachedInputTokens: 0,
    inputTokens: 3000,
    retry: true,
  };
  const tool = { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "cat secret.txt" }) };
  attachSignals(
    [
      { timestamp, type: "turn_context", payload: { effort: "medium" } },
      { timestamp, payload: tool },
      { timestamp, payload: { type: "function_call_output", output: "x".repeat(30001) } },
    ],
    [first, second],
    "/repo",
  );
  const third = { ...first, signals: undefined } as PricingRequest;
  attachSignals(
    [{ timestamp, message: { content: [{ type: "tool_use", name: "Bash", input: { command: "cat secret.txt" } }] } }],
    [third],
    "/repo",
    true,
  );
  third.timestamp = "2026-12-12T10:55:00Z";
  const a = { sourceClient: "codex", repoRoot: "/repo", repoName: "repo", pricingRequests: [first, second] } as NormalizedUsage;
  const b = { ...a, sourceClient: "claude", pricingRequests: [third] } as NormalizedUsage;
  first.signals!.errors = 2;
  a.importantCommandFailures = 1;
  const report = efficiency([a, b], [{ session: a, request: second }], [0.25]);
  expect(report).toMatchObject({
    toolErrors: 2,
    failures: 1,
    sharedReads: 1,
    repeatedReads: 1,
    reuseDrops: 1,
    maxGrowth: 1000,
    largeResults: 1,
    retries: 1,
    retryCost: 0.25,
  });
  expect(report.evidence.find(row => row.repeats)?.client).toBe("codex");
  expect(report.efforts.some((r) => r.effort === "medium")).toBe(true);
  expect(JSON.stringify([report, first])).not.toContain("secret.txt");
});

it("recognises literal Codex wrappers and leaves dynamic code unresolved", () => {
  const timestamp = "2026-12-12T11:00:00Z";
  const req: PricingRequest = {
    model: "m",
    timestamp,
    inputTokens: 2000,
    cachedInputTokens: 0,
    outputTokens: 10,
    reasoningTokens: 0,
  };
  const calls = ['text(await tools.exec_command({cmd:"cat a",workdir:"/repo"}))', "await tools.exec_command({cmd:dynamic()})"];
  attachSignals(
    calls.map((input) => ({ timestamp, payload: { type: "custom_tool_call", name: "exec", input } })),
    [req],
    "/repo",
  );
  expect(req.signals?.reads).toHaveLength(1);
  expect(req.signals?.opaqueCalls).toBe(1);
});
it("counts copied Claude records only once across transcripts", () => {
  const timestamp = "2026-12-12T11:00:00Z";
  const req: PricingRequest = {
    model: "m",
    timestamp,
    inputTokens: 1,
    cachedInputTokens: 0,
    outputTokens: 1,
    reasoningTokens: 0,
  };
  const fork = { ...req };
  const records = [
    { timestamp, uuid: "x", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "a" } }] } },
  ];
  const seen = new Set<string>();
  for (const r of [req, fork]) attachSignals(records, [r], "/repo", true, seen);
  expect(req.signals?.reads).toHaveLength(1);
  expect(fork.signals?.reads).toHaveLength(0);
});

it("keeps effort unknown after a reset and skips nonadjacent requests", () => {
  const first: PricingRequest = {
    ordinal: 0,
    model: "m",
    timestamp: "2026-12-12T11:00:00Z",
    inputTokens: 2000,
    cachedInputTokens: 1500,
    outputTokens: 1,
    reasoningTokens: 0,
  };
  const second = { ...first, ordinal: 2, cachedInputTokens: 0, timestamp: "2026-12-12T11:02:00Z" };
  attachSignals(
    [
      { timestamp: first.timestamp, type: "turn_context", payload: { effort: "high" } },
      { timestamp: "2026-12-12T11:01:00Z" },
      { type: "turn_context", payload: {} },
      { timestamp: second.timestamp, type:"event_msg" },
    ],
    [first, second],
    "/repo",
  );
  expect(first.signals?.effort).toBe("high");
  expect(second.signals?.effort).toBeUndefined();
  const report = efficiency([{ pricingRequests: [first, second] } as NormalizedUsage], [], []);
  expect(report.comparisons).toBe(0);
  expect(report.reuseDrops).toBe(0);
});

it("does not carry recorded Claude effort into an unlabeled request", () => {
  const requests = ["11:00", "11:01"].map(time => ({ timestamp: "2026-12-12T" + time + ":00Z" } as PricingRequest));
  attachSignals([
    { timestamp: requests[0]!.timestamp, effort: "high" },
    { timestamp: requests[1]!.timestamp },
  ], requests, "/repo", true);
  expect(requests.map(request => request.signals?.effort)).toEqual(["high", undefined]);
});

it("counts the same signals from fingerprinted Claude records as from raw ones", () => {
  const time = "2026-12-15T10:00:00Z";
  const call = (type: string, id: string, name: string, input: unknown) => ({ type, id, name, input });
  const raw = [
    { type: "assistant", uuid: "a", timestamp: time, effort: "low", message: { content: [
      call("tool_use", "1", "Read", { file_path: "src/a.ts", offset: 5 }), call("tool_use", "2", "Bash", { command: "pnpm test", workdir: "/other" }),
      call("tool_use", "2", "Bash", { command: "duplicate id" }), call("tool_use", "3", "Bash", { command: "sed -n 1,5p a.ts" }), call("tool_use", "4", "Edit", { file_path: "a.ts" }),
      call("custom_tool_call", "5", "exec", 'tools.exec_command({"cmd":"git status"})'), call("custom_tool_call", "6", "exec", "opaque()"),
    ] } },
    { type: "user", uuid: "b", timestamp: time, message: { content: [{ type: "tool_result", tool_use_id: "1", is_error: true, content: "x".repeat(30_001) }] } },
    { type: "system", uuid: "c", timestamp: time, subtype: "compact_boundary" },
  ];
  const signals = (records: unknown[]) => {
    const request: { timestamp: string; signals?: ToolSignals } = { timestamp: time };
    attachSignals(records, [request], "/repo", true);
    return request.signals;
  };
  expect(signals(raw)).toMatchObject({ opaqueCalls: 1, large: 1, errors: 1, compactions: 1 });
  expect(signals(raw)!.commands).toHaveLength(2);
  expect(signals(fingerprintClaudeSignals(raw.map(claudeSignalRecord), "/repo"))).toEqual(signals(raw));
});
