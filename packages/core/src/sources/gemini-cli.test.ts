import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { geminiRequestFromTokens, scanGeminiCli } from "./gemini-cli.js";

const tempDirs: string[] = [];
const pricing = { "gemini-4-neon": { inputPerMillion: 3, cachedInputPerMillion: 0.15, outputPerMillion: 15, reasoningOutputPerMillion: 15 } };

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function writeChat(home: string, project: string, name: string, content: string): string {
  const dir = path.join(home, "tmp", project, "chats");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), content);
  return dir;
}

describe("Gemini CLI adapter", () => {
  it("imports JSON chat recordings and maps hashed project folders through the registry", () => {
    const home = makeTempDir();
    const projectRoot = "/work/gemini-repo";
    const hash = crypto.createHash("sha256").update(projectRoot).digest("hex");
    fs.writeFileSync(path.join(home, "projects.json"), JSON.stringify({ projects: { [projectRoot]: "gemini-repo" } }));
    writeChat(home, hash, "session-2026-12-01T10-00-a.json", JSON.stringify({
      sessionId: "s1",
      projectHash: hash,
      startTime: "2026-12-01T10:00:00.000Z",
      lastUpdated: "2026-12-01T10:05:00.000Z",
      messages: [
        { id: "u1", timestamp: "2026-12-01T10:00:00.000Z", type: "user", content: "private" },
        { id: "g1", timestamp: "2026-12-01T10:00:05.000Z", type: "gemini", model: "gemini-4-neon", content: "private", tokens: { input: 10_000, output: 200, cached: 8_000, thoughts: 300, tool: 50, total: 10_550 } },
        { id: "g2", timestamp: "2026-12-01T10:01:00.000Z", type: "gemini", content: "no tokens yet" },
      ],
    }));
    const result = scanGeminiCli({ geminiHome: home, pricing });
    expect(result.sessions).toHaveLength(1);
    const session = result.sessions[0]!;
    expect(session).toMatchObject({ id: "gemini-cli:s1", sourceClient: "gemini-cli", cwd: projectRoot, model: "gemini-4-neon", provider: "google", userPromptCount: 1 });
    // promptTokenCount (10,000) already contains the 8,000 cached tokens; tool prompt tokens add input.
    expect(session.inputTokens).toBe(10_050);
    expect(session.cachedInputTokens).toBe(8_000);
    expect(session.outputTokens).toBe(200);
    expect(session.reasoningTokens).toBe(300);
    expect(session.totalTokens).toBe(10_550);
    expect(session.pricingRequests).toEqual([expect.objectContaining({ requestInputTokens: 10_050, timestamp: "2026-12-01T10:00:05.000Z", sourceClient: "gemini-cli" })]);
    // 2,050 * 3 + 8,000 * 0.15 + 500 * 15 per 1M.
    expect(session.estimatedCostUsd).toBe(0.01485);
  });

  it("dedupes streamed JSONL rewrites and JSON/JSONL copies by message id, tolerating malformed lines", () => {
    const home = makeTempDir();
    fs.mkdirSync(path.join(home, "tmp", "short-id"), { recursive: true });
    fs.writeFileSync(path.join(home, "tmp", "short-id", ".project_root"), "/work/marker-repo\n");
    const record = (id: string, output: number) => JSON.stringify({ id, timestamp: "2026-12-02T09:00:00.000Z", type: "gemini", model: "gemini-4-neon", tokens: { input: 100, output, cached: 0, thoughts: 0, tool: 0 } });
    writeChat(home, "short-id", "session-b.jsonl", [JSON.stringify({ sessionId: "s2", startTime: "2026-12-02T09:00:00.000Z" }), record("g1", 5), "{broken", record("g1", 7), record("g2", 1), JSON.stringify({ $set: { lastUpdated: "2026-12-02T09:10:00.000Z" } })].join("\n"));
    writeChat(home, "short-id", "session-b.json", JSON.stringify({ sessionId: "s2", messages: [JSON.parse(record("g1", 7))] }));
    const result = scanGeminiCli({ geminiHome: home, pricing });
    expect(result.sessions).toHaveLength(1);
    const session = result.sessions[0]!;
    expect(session.cwd).toBe("/work/marker-repo");
    expect(session.pricingRequests).toHaveLength(2);
    expect(session.outputTokens).toBe(8);
    expect(session.sourcePath.endsWith(".jsonl")).toBe(true);
    expect(session.parseStatus).toBe("partial");
    expect(result.stats.malformedFileCount).toBe(1);
  });

  it("keeps sessions without token data visible with unknown cost and unresolved projects flagged", () => {
    const home = makeTempDir();
    writeChat(home, "unknown-project", "session-c.json", JSON.stringify({ sessionId: "s3", startTime: "2026-12-03T00:00:00.000Z", messages: [{ id: "u", type: "user" }] }));
    writeChat(home, "unknown-project", "broken.json", "{");
    const result = scanGeminiCli({ geminiHome: home, pricing });
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]).toMatchObject({ estimatedCostUsd: undefined, startedAt: "2026-12-03T00:00:00.000Z", repoName: "Unknown repo/folder" });
    expect(result.sessions[0]?.warnings).toEqual(expect.arrayContaining(["missing_token_breakdown", "gemini_cli_project_path_unresolved"]));
    expect(result.stats.parseFailureCount).toBe(1);
  });

  it("does not date untimed messages with the session start", () => {
    const home = makeTempDir();
    writeChat(home, "p", "session-u.json", JSON.stringify({ sessionId: "su", startTime: "2026-11-20T00:00:00.000Z", messages: [{ id: "g", type: "gemini", model: "gemini-4-neon", tokens: { input: 10, output: 1 } }] }));
    const session = scanGeminiCli({ geminiHome: home, pricing }).sessions[0]!;
    expect(session.pricingRequests?.[0]?.timestamp).toBeUndefined();
    expect(session.startedAt).toBe("2026-11-20T00:00:00.000Z");
    expect(session.warnings).toContain("request_timestamp_missing");
  });

  it("reconciles exclusive cached totals and handles a missing home", () => {
    expect(geminiRequestFromTokens({ input: 100, cached: 400, output: 10 }, "gemini-4-neon", undefined)).toMatchObject({ inputTokens: 500, cachedInputTokens: 400 });
    expect(geminiRequestFromTokens({ input: 1_000, cached: 400, output: 10, total: 1_410 }, "models/gemini-4-neon", undefined)).toMatchObject({ model: "gemini-4-neon", inputTokens: 1_400 });
    expect(geminiRequestFromTokens({ input: 1_000, cached: 400, output: 10, total: 1_010 }, "gemini-4-neon", undefined)).toMatchObject({ inputTokens: 1_000 });
    expect(geminiRequestFromTokens({ input: 0, output: 0 }, "gemini-4-neon", undefined)).toBeUndefined();
    const missing = scanGeminiCli({ geminiHome: path.join(makeTempDir(), "nope"), pricing });
    expect(missing.sessions).toEqual([]);
    expect(missing.source.available).toBe(false);
  });
});

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-gemini-"));
  tempDirs.push(dir);
  return dir;
}
