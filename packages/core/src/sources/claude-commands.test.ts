import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { buildCostAnalysis } from "../analysis.js";
import { buildDashboardSnapshot } from "../dashboard.js";
import { defaultPricing } from "../pricing.js";
import { scanClaude } from "./claude.js";

let home: string;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-claude-commands-")); });
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const timestamp = "2026-12-15T10:00:00.000Z";
const user = (content: unknown, extra = {}) => ({ type: "user", timestamp, message: { role: "user", content }, ...extra });
const caveat = user("<local-command-caveat>Fictional caveat</local-command-caveat>", { isMeta: true });
const command = user("<command-name>/usage</command-name>\n<command-message>usage</command-message>");
const output = { type: "system", subtype: "local_command", timestamp, content: "<local-command-stdout>Fictional output</local-command-stdout>" };
const usage = { type: "assistant", timestamp, requestId: "r", message: { id: "m", role: "assistant", model: "claude-opus-5-6", content: [], usage: { input_tokens: 1000, output_tokens: 100 } } };

function scan(sessions: Record<string, unknown[]>, raw: Record<string, string> = {}) {
  const dir = path.join(home, "projects", "-tmp-fictional");
  fs.mkdirSync(dir, { recursive: true });
  for (const [id, records] of Object.entries(sessions)) fs.writeFileSync(path.join(dir, `${id}.jsonl`), records.map((record) => JSON.stringify({ sessionId: id, cwd: "/tmp/fictional", ...(record as object) })).join("\n"));
  for (const [id, text] of Object.entries(raw)) fs.appendFileSync(path.join(dir, `${id}.jsonl`), text);
  return scanClaude({ claudeHome: home, pricing: defaultPricing });
}

it("recognizes finished local commands in both transcript shapes", () => {
  const { sessions } = scan({
    wrapped: [{ type: "mode" }, caveat, command, output, { type: "last-prompt" }],
    system: [{ type: "system", subtype: "local_command", timestamp, content: "<command-name>/model</command-name>" }, output],
    userOutput: [command, user("<local-command-stdout></local-command-stdout>")],
    twice: [command, output, { ...output, content: "<local-command-stderr>Fictional note</local-command-stderr>" }, caveat, command, output],
    // Written when a session opens and after each local command, before any request exists.
    routed: [{ type: "api-request-route", provider: "anthropic" }, command, output, { type: "api-request-route", provider: "anthropic" }],
  });
  expect(sessions).toHaveLength(5);
  for (const session of sessions) {
    expect(session).toMatchObject({ estimatedCostUsd: 0, totalTokens: 0 });
    expect(session.warnings).toContain("claude_local_commands_only");
    expect(session.warnings).not.toContain("missing_token_breakdown");
    expect(session.warnings).not.toContain("unknown_pricing");
  }
});

// Valid JSON that is not a transcript record.
const oddValues = ['[{"type":"assistant"}]', "[]", '"text"', "7", "true", "null"];

it("keeps every uncertain transcript a usage gap", () => {
  const { sessions } = scan({
    prompt: [command, output, user("Fix the fictional bug")],
    skillPrompt: [command, output, user([{ type: "text", text: "Expanded skill instructions" }], { isMeta: true })],
    unfinished: [command],
    reply: [command, output, { type: "assistant", timestamp, message: { role: "assistant", model: "<synthetic>", content: [], usage: { input_tokens: 0, output_tokens: 0 } } }],
    request: [command, output, { type: "api-request", timestamp }],
    apiError: [command, output, { type: "system", subtype: "api_error", timestamp }],
    unknownRecord: [command, output, { type: "something-new", timestamp }],
    damaged: [command, output],
    bookkeeping: [{ type: "mode" }],
    laterUnfinished: [command, output, command],
    laterSkill: [command, output, user("<command-message>fictional</command-message>\n<command-name>/fictional-skill</command-name>")],
    overlapping: [command, command, output],
    trailingText: [user("<command-name>/usage</command-name>\nPlease also fix the fictional bug"), output],
    textAfterOutput: [command, { ...output, content: `${output.content}\nFictional reply` }],
    outputOnly: [output],
    ...Object.fromEntries(oddValues.map((_, index) => [`odd${index}`, [command, output]])),
  }, {
    ...Object.fromEntries(oddValues.map((value, index) => [`odd${index}`, `\n${value}`])), damaged: "\n{not json" });
  expect(sessions).toHaveLength(15 + oddValues.length);
  for (const session of sessions) {
    expect(session.warnings, session.id).toContain("missing_token_breakdown");
    expect(session.estimatedCostUsd, session.id).toBeUndefined();
  }
});

it("leaves confirmed command sessions visible without lowering any usage or cost score", () => {
  const sessions = scan({ real: [user("Fix it"), usage], local: [caveat, command, output], local2: [command, output] }).sessions;
  const input = { sources: [{ id: "claude" as const, label: "Claude Code", available: true, paths: [], warnings: [] }], sourceStats: [], pricing: defaultPricing };
  const mixed = buildDashboardSnapshot({ ...input, sessions });
  const alone = buildDashboardSnapshot({ ...input, sessions: sessions.filter((session) => session.totalTokens > 0) });
  expect(mixed.sessions).toHaveLength(3);
  expect(mixed.confidence).toMatchObject({ missingTokenSessions: 0, tokenDataPct: 1, pricingCoveragePct: 1, score: alone.confidence.score });
  expect(mixed.confidence.issues.map((issue) => issue.id)).toEqual(alone.confidence.issues.map((issue) => issue.id));
  expect(mixed.summary).toMatchObject({ unknownCostSessions: 0, estimatedCostUsd: alone.summary.estimatedCostUsd });
  expect(mixed.models.map((model) => model.id)).toEqual(["claude-opus-5-6"]);
  const analysis = buildCostAnalysis({ sessions, pricing: defaultPricing, now: new Date("2026-12-16T00:00:00Z") });
  expect(analysis.weekly.current.missingUsageSessions).toBe(0);
  expect(analysis.tasks).toMatchObject({ taskCount: 1, unpricedTaskCount: 0 });
});

it("does not raise the no-token alarm when a view holds only command sessions", () => {
  const sessions = scan({ local: [command, output] }).sessions;
  const { confidence } = buildDashboardSnapshot({ sources: [{ id: "claude", label: "Claude Code", available: true, paths: [], warnings: [] }], sourceStats: [], pricing: defaultPricing, sessions });
  expect(confidence.issues.map((issue) => issue.id)).not.toContain("no-token-data");
  expect(confidence.issues.map((issue) => issue.id)).not.toContain("missing-token-data");
});
