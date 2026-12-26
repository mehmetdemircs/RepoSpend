import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultPricing } from "../pricing.js";
import { scanClaude } from "./claude.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Claude Code adapter", () => {
  it("caches no prompt, title, command, argument, tool result or damaged text, and still reports previews and signals", () => {
    const original = process.env.REPOSPEND_HOME;
    const repospendHome = process.env.REPOSPEND_HOME = makeTempDir();
    try {
      const claudeHome = makeTempDir();
      const project = path.join(claudeHome, "projects", "private");
      fs.mkdirSync(project, { recursive: true });
      const at = (n: number) => `2026-12-15T10:0${n}:00Z`;
      const call = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });
      const command = call("t1", "Bash", { command: "curl -H 'Authorization: SENTINEL-token' https://example.invalid", description: "SENTINEL" });
      const records = [
        { type: "ai-title", aiTitle: "SENTINEL title é" },
        { type: "user", uuid: "u1", timestamp: at(0), cwd: "/tmp/fictional", message: { role: "user", content: "SENTINEL prompt é" } },
        { type: "assistant", uuid: "u2", timestamp: at(1), requestId: "r1", effort: "SENTINEL", message: { id: "m1", role: "assistant", model: "claude-opus-5-6", content: [{ type: "text", text: "SENTINEL reply" }, command, call("t2", "Read", { file_path: "/tmp/SENTINEL/.env" }), call("t3", "Bash", { command: "cat SENTINEL.txt" }), call("t4", "Write", { file_path: "a", content: "SENTINEL" })], usage: { input_tokens: 1000, output_tokens: 10, note: "SENTINEL", cache_creation: { note: "SENTINEL" } } } },
        { type: "user", uuid: "u3", timestamp: at(2), toolUseResult: { stderr: "SENTINEL" }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: `SENTINEL ${"x".repeat(40_000)}` }] } },
        { type: "assistant", uuid: "u4", timestamp: at(3), requestId: "r2", effort: "high", message: { id: "m2", role: "assistant", model: "claude-opus-5-6", content: [{ ...command, id: "t5" }], usage: { input_tokens: 1000, output_tokens: 10 } } },
      ];
      fs.writeFileSync(path.join(project, "one.jsonl"), `${records.map((record) => JSON.stringify(record)).join("\r\n")}\nSENTINEL not json\n["SENTINEL"]\n`);
      const scan = () => scanClaude({ claudeHome, pricing: defaultPricing }).sessions;
      const first = scan();
      const dir = path.join(repospendHome, "cache", "parse-v3", "claude-session");
      const files = fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".json"));
      expect(files).toHaveLength(1);
      expect(fs.readFileSync(path.join(dir, files[0]!), "utf8")).not.toMatch(/SENTINEL|Authorization|curl|\.env/);
      expect(scan()).toEqual(first);

      const [session] = first;
      expect(session).toMatchObject({ title: "SENTINEL title é", parseStatus: "partial", parseErrors: ["jsonl_line_6:invalid_json", "jsonl_line_7:not_a_record"] });
      expect(session!.promptTimeline?.map((item) => item.text)).toEqual(["SENTINEL prompt é", "SENTINEL reply"]);
      const [one, two] = session!.pricingRequests!.map((request) => request.signals!);
      expect(one).toMatchObject({ opaqueCalls: 0, large: 0, errors: 0 });
      expect([one!.commands.length, one!.reads.length]).toEqual([1, 2]);
      expect(one!.effort).toBeUndefined();
      // The repeated command keeps its fingerprint.
      expect(two).toMatchObject({ commands: one!.commands, large: 1, errors: 1, effort: "high" });
    } finally {
      if (original === undefined) delete process.env.REPOSPEND_HOME;
      else process.env.REPOSPEND_HOME = original;
    }
  });

  it("reads an unchanged transcript once, rereads a grown one and keeps results and deduplication identical", () => {
    const original = process.env.REPOSPEND_HOME;
    const repospendHome = process.env.REPOSPEND_HOME = makeTempDir();
    try {
      const claudeHome = makeTempDir();
      const project = path.join(claudeHome, "projects", "cached");
      fs.mkdirSync(project, { recursive: true });
      const row = (id: string, output: number) => `${JSON.stringify({ type: "assistant", timestamp: "2026-12-15T10:00:00Z", requestId: id, uuid: `${id}-${output}`, message: { id, model: "claude-opus-5-6", content: [{ type: "tool_use", id: `t-${id}`, name: "Bash", input: { command: "pnpm test" } }], usage: { input_tokens: 1000, output_tokens: output } } })}\n`;
      const large = JSON.stringify({ type: "user", timestamp: "2026-12-15T10:01:00Z", uuid: "u", message: { content: [{ type: "tool_result", tool_use_id: "t-a", content: "é".repeat(700_000) }] } });
      // "b" was copied into a second transcript with a later, larger count.
      fs.writeFileSync(path.join(project, "one.jsonl"), `${row("a", 10)}${large}\n${row("b", 20)}`);
      fs.writeFileSync(path.join(project, "two.jsonl"), `${row("b", 50)}{damaged\n${row("c", 30)}`);
      const scan = () => scanClaude({ claudeHome, pricing: defaultPricing }).sessions;
      const first = scan();
      expect(first.reduce((sum, session) => sum + session.outputTokens, 0)).toBe(90);
      expect(first.some((session) => session.pricingRequests?.some((request) => request.signals?.large === 1))).toBe(true);
      expect(first.find((session) => session.sourcePath.endsWith("two.jsonl"))!.parseErrors?.[0]).toMatch(/^jsonl_line_2:/);

      // Whole-file reads use 1 MB buffers; previews read single lines.
      const read = vi.spyOn(fs, "readSync");
      const transcriptsRead = () => read.mock.calls.filter((call) => (call as unknown[]).length === 2).length;
      expect(scan()).toEqual(first);
      expect(transcriptsRead()).toBe(0);
      fs.appendFileSync(path.join(project, "two.jsonl"), row("d", 5));
      expect(scan().reduce((sum, session) => sum + session.outputTokens, 0)).toBe(95);
      // One read for the content, one that finds the end.
      expect(transcriptsRead()).toBe(2);
      read.mockRestore();
      const entries = fs.readdirSync(path.join(repospendHome, "cache", "parse-v3", "claude-session"), { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".json"));
      expect(entries).toHaveLength(2);
    } finally {
      if (original === undefined) delete process.env.REPOSPEND_HOME;
      else process.env.REPOSPEND_HOME = original;
    }
  });

  it("gives distinct detail links to transcripts with the same session ID", () => {
    const claudeHome = makeTempDir();
    const project = path.join(claudeHome, "projects", "shared");
    fs.mkdirSync(project, { recursive: true });
    for (const id of ["a", "b"]) {
      fs.writeFileSync(path.join(project, `${id}.jsonl`), JSON.stringify({ type: "assistant", sessionId: "shared", requestId: id, message: { id, model: "claude-opus-5-5", usage: { input_tokens: 100, output_tokens: 1 } } }));
    }
    const now = Date.parse("2026-12-12T00:00:00Z");
    const daysAgo = (days: number) => now - days * 86_400_000;
    const older = new Date(daysAgo(10));
    const recent = new Date(daysAgo(1));
    fs.utimesSync(path.join(project, "a.jsonl"), older, older);
    fs.utimesSync(path.join(project, "b.jsonl"), recent, recent);
    const scan = (days: number) => scanClaude({ claudeHome, pricing: defaultPricing, scanWindow: { fromMs: daysAgo(days) } }).sessions;
    const both = scan(14);
    expect(new Set(both.map((session) => session.id)).size).toBe(2);
    const week = scan(7);
    expect(week).toHaveLength(1);
    expect(week[0]?.id).toBe(both.find((session) => session.sourcePath.endsWith("b.jsonl"))?.id);
  });

  it("emits only one unknown-pricing warning when a request has no model", () => {
    const claudeHome = makeTempDir();
    const project = path.join(claudeHome, "projects", "unknown-model");
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, "unknown.jsonl"), JSON.stringify({ type: "assistant", sessionId: "unknown", timestamp: "2026-10-17T10:00:00Z", message: { role: "assistant", usage: { input_tokens: 10, output_tokens: 1 } } }));
    const result = scanClaude({ claudeHome, pricing: defaultPricing });
    expect(result.sessions[0]?.warnings.filter((warning) => warning === "unknown_pricing")).toHaveLength(1);
  });

  it("keeps untimed usage when splitting a multi-day session, dated by its transcript neighbour", () => {
    const claudeHome = makeTempDir();
    const project = path.join(claudeHome, "projects", "untimed");
    fs.mkdirSync(project, { recursive: true });
    const row = (id: string, timestamp: string | undefined, input: number) => ({ type: "assistant", sessionId: "untimed", requestId: id, ...(timestamp ? { timestamp } : {}), message: { id, role: "assistant", model: "claude-opus-5-5", usage: { input_tokens: input, output_tokens: 1 } } });
    fs.writeFileSync(path.join(project, "untimed.jsonl"), [row("a", "2026-10-17T10:00:00Z", 100), row("b", undefined, 20), row("c", "2026-10-18T10:00:00Z", 300), row("d", undefined, 4)].map((r) => JSON.stringify(r)).join("\n"));
    const result = scanClaude({ claudeHome, pricing: defaultPricing });
    expect(result.sessions.map((session) => [session.startedAt?.slice(0, 10), session.inputTokens])).toEqual([["2026-10-17", 120], ["2026-10-18", 304]]);
    expect(result.sessions.reduce((sum, session) => sum + (session.pricingRequests?.length ?? 0), 0)).toBe(4);
    expect(result.sessions.every((session) => session.warnings.includes("claude_untimed_usage_dated_by_neighbour"))).toBe(true);
    expect(result.sessions[0]?.pricingRequests?.map((request) => request.timestamp)).toEqual(["2026-10-17T10:00:00.000Z", undefined]);
  });

  it("flags cache writes without a TTL split instead of inventing one", () => {
    const claudeHome = makeTempDir();
    const project = path.join(claudeHome, "projects", "ttl");
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, "ttl.jsonl"), JSON.stringify({ type: "assistant", sessionId: "ttl", timestamp: "2026-10-17T10:00:00Z", message: { id: "m", role: "assistant", model: "claude-opus-5-5", usage: { input_tokens: 10, cache_creation_input_tokens: 1_000, cache_creation: { ephemeral_1h_input_tokens: 400 }, output_tokens: 1 } } }));
    const session = scanClaude({ claudeHome, pricing: defaultPricing }).sessions[0]!;
    expect(session.warnings).toContain("claude_cache_write_ttl_unknown");
    expect(session.cacheCreationInputTokens).toBe(1_000);
    expect(session.cacheCreationInputTokens1h).toBe(400);
    expect(session.cacheCreationInputTokens5m).toBe(0);
    expect((session.sourceMetadata?.claude as { cacheCreationInputTokensUnknownTtl?: number }).cacheCreationInputTokensUnknownTtl).toBe(600);
    expect(session.pricingRequests?.[0]).toMatchObject({ cacheCreationInputTokens: 1_000, cacheCreationInputTokens1h: 400, sourceClient: "claude" });
  });

  it("preserves numeric-string input counts across deduplicated streaming records", () => {
    const claudeHome = makeTempDir();
    const project = path.join(claudeHome, "projects", "numeric-input");
    fs.mkdirSync(project, { recursive: true });
    const rows = ["5000", "6000"].map((input) => ({ type: "assistant", sessionId: "numeric", requestId: "request", timestamp: "2026-10-17T10:00:00Z", message: { id: "message", role: "assistant", model: "claude-haiku-5-5", usage: { input_tokens: input, output_tokens: 1 } } }));
    fs.writeFileSync(path.join(project, "numeric.jsonl"), rows.map((row) => JSON.stringify(row)).join("\n"));
    const result = scanClaude({ claudeHome, pricing: defaultPricing });
    expect(result.sessions[0]?.inputTokens).toBe(6_000);
    expect(result.sessions[0]?.estimatedCostUsd).toBe(0.000601);
  });

  it("keeps Haiku cost unknown when the uncached prompt count is absent", () => {
    const claudeHome = makeTempDir();
    const project = path.join(claudeHome, "projects", "partial-haiku");
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, "partial.jsonl"), JSON.stringify({ type: "assistant", sessionId: "partial-haiku", timestamp: "2026-10-17T10:00:00Z", requestId: "partial", message: { id: "partial", role: "assistant", model: "claude-haiku-5-5", usage: { cache_read_input_tokens: 95_000, output_tokens: 1_000 } } }));
    const result = scanClaude({ claudeHome, pricing: defaultPricing });
    expect(result.sessions[0]?.estimatedCostUsd).toBeUndefined();
  });

  it("prices mixed Haiku context tiers per deduplicated request including cached prompt tokens", () => {
    const claudeHome = makeTempDir();
    const project = path.join(claudeHome, "projects", "haiku");
    fs.mkdirSync(project, { recursive: true });
    const record = (id: string, input: number, cached: number, writes: number) => ({ type: "assistant", sessionId: "haiku", timestamp: "2026-10-17T10:00:00Z", requestId: id, message: { id, role: "assistant", model: "claude-haiku-5-5", usage: { input_tokens: input, cache_read_input_tokens: cached, cache_creation_input_tokens: writes, cache_creation: { ephemeral_5m_input_tokens: writes }, output_tokens: 1_000 } } });
    const records = [record("one", 60_000, 30_000, 10_000), record("two", 60_000, 30_000, 10_000), record("large", 60_001, 30_000, 10_000)];
    fs.writeFileSync(path.join(project, "haiku.jsonl"), [...records, records[2]].map((row) => JSON.stringify(row)).join("\n"));
    const result = scanClaude({ claudeHome, pricing: defaultPricing });
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]?.inputTokens).toBe(300_001);
    expect(result.sessions[0]?.estimatedCostUsd).toBe(0.056351);
  });

  it("handles a missing Claude directory gracefully", () => {
    const claudeHome = makeTempDir();
    fs.rmSync(claudeHome, { recursive: true, force: true });

    const result = scanClaude({ claudeHome, pricing: {} });

    expect(result.sessions).toEqual([]);
    expect(result.source.available).toBe(false);
    expect(result.source.warnings.some((warning) => warning.includes("projects directory not found"))).toBe(true);
  });

  it("handles an empty Claude projects directory", () => {
    const claudeHome = makeTempDir();
    fs.mkdirSync(path.join(claudeHome, "projects"), { recursive: true });

    const result = scanClaude({ claudeHome, pricing: {} });

    expect(result.sessions).toEqual([]);
    expect(result.source.available).toBe(false);
    expect(result.stats.projectsExists).toBe(true);
    expect(result.stats.sessionFileCount).toBe(0);
  });

  it("parses a valid Claude session and calculates API-equivalent cost", () => {
    const claudeHome = makeTempDir();
    const repo = makeTempDir();
    fs.mkdirSync(path.join(repo, ".git"));
    const projectDir = path.join(claudeHome, "projects", "-tmp-repospend-claude");
    fs.mkdirSync(projectDir, { recursive: true });
    const sessionPath = path.join(projectDir, "session-a.jsonl");
    fs.writeFileSync(
      sessionPath,
      [
        JSON.stringify({ type: "user", sessionId: "session-a", timestamp: "2026-05-18T10:00:00.000Z", cwd: repo, gitBranch: "main", entrypoint: "cli", message: { role: "user", content: "synthetic prompt" } }),
        JSON.stringify({ type: "ai-title", sessionId: "session-a", aiTitle: "Synthetic Claude session" }),
        JSON.stringify({
          type: "assistant",
          sessionId: "session-a",
          timestamp: "2026-05-18T10:00:02.000Z",
          cwd: repo,
          message: {
            role: "assistant",
            model: "claude-sonnet-4-5-20250929",
            content: [{ type: "text", text: "synthetic assistant reply" }, { type: "tool_use", name: "Edit" }],
            usage: {
              input_tokens: 1_000_000,
              cache_creation_input_tokens: 100_000,
              cache_read_input_tokens: 200_000,
              output_tokens: 300_000,
              cache_creation: {
                ephemeral_5m_input_tokens: 40_000,
                ephemeral_1h_input_tokens: 60_000,
              },
              service_tier: "priority",
              speed: "standard",
            },
          },
        }),
      ].join("\n"),
    );

    const result = scanClaude({ claudeHome, pricing: { "claude-sonnet-4-5": { inputPerMillion: 3, cacheCreationInput5mPerMillion: 3.75, cacheCreationInput1hPerMillion: 6, cacheCreationInputPerMillion: 6, cachedInputPerMillion: 0.3, outputPerMillion: 15 } } });

    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]?.sourceClient).toBe("claude");
    expect(result.sessions[0]?.sourceApp).toBe("Terminal");
    expect(result.sessions[0]?.detectedSurface).toBe("terminal_cli");
    expect(result.sessions[0]?.repoRoot).toBe(repo);
    expect(result.sessions[0]?.model).toBe("claude-sonnet-4-5-20250929");
    expect(result.sessions[0]?.inputTokens).toBe(1_300_000);
    expect(result.sessions[0]?.cacheCreationInputTokens).toBe(100_000);
    expect(result.sessions[0]?.cacheCreationInputTokens5m).toBe(40_000);
    expect(result.sessions[0]?.cacheCreationInputTokens1h).toBe(60_000);
    expect(result.sessions[0]?.cachedInputTokens).toBe(200_000);
    expect(result.sessions[0]?.outputTokens).toBe(300_000);
    expect(result.sessions[0]?.totalTokens).toBe(1_600_000);
    expect(result.sessions[0]?.tokenAggregationMethod).toBe("direct_usage");
    expect(result.sessions[0]?.serviceTier).toBe("priority");
    expect(result.sessions[0]?.serviceTierSource).toBe("session_usage");
    expect(result.sessions[0]?.serviceTierConfidence).toBe("high");
    expect(result.sessions[0]?.sourceMetadata?.claude).toMatchObject({ serviceTiers: ["priority"], speeds: ["standard"], cacheCreationInputTokens5m: 40_000, cacheCreationInputTokens1h: 60_000 });
    expect(result.sessions[0]?.estimatedCostUsd).toBe(8.07);
    expect(result.sessions[0]?.messageCount).toBe(2);
    expect(result.sessions[0]?.fileEditCount).toBe(1);
    expect(result.sessions[0]?.promptTimeline).toEqual([
      { role: "user", text: "synthetic prompt", timestamp: "2026-05-18T10:00:00.000Z" },
      { role: "assistant", text: "synthetic assistant reply", timestamp: "2026-05-18T10:00:02.000Z" },
    ]);
    expect(result.sessions[0]?.title).toBe("Synthetic Claude session");
    expect(result.stats.serviceTier).toBe("priority");
  });

  it("uses Claude usage speed when service_tier is absent", () => {
    const claudeHome = makeTempDir();
    const projectDir = path.join(claudeHome, "projects", "-tmp-speed-only");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "speed-only.jsonl"),
      JSON.stringify({
        type: "assistant",
        sessionId: "speed-only",
        timestamp: "2026-05-18T10:00:00.000Z",
        cwd: "/tmp/speed-only",
        message: { role: "assistant", model: "claude-haiku-4-5", usage: { input_tokens: 100, output_tokens: 20, speed: "fast" } },
      }),
    );

    const result = scanClaude({ claudeHome, pricing: { "claude-haiku-4-5": { inputPerMillion: 1, outputPerMillion: 5 } } });

    expect(result.sessions[0]?.serviceTier).toBe("fast");
    expect(result.sessions[0]?.serviceTierDetail).toBe("Claude usage.speed: fast");
    expect(result.sessions[0]?.sourceMetadata?.claude).toMatchObject({ serviceTiers: [], speeds: ["fast"], serviceTier: "fast", speed: "fast" });
    expect(result.stats.serviceTier).toBe("fast");
  });

  it("imports desktop local-agent session files without a projects path segment", () => {
    const home = makeTempDir();
    const repo = makeTempDir();
    fs.mkdirSync(path.join(repo, ".git"));
    const sessionDir = path.join(home, ".config", "Claude", "local-agent-mode-sessions", "local-session");
    fs.mkdirSync(sessionDir, { recursive: true });
    fs.writeFileSync(
      path.join(sessionDir, "audit.jsonl"),
      JSON.stringify({
        type: "assistant",
        sessionId: "local-session",
        timestamp: "2026-05-18T10:00:00.000Z",
        cwd: repo,
        entrypoint: "local-agent",
        message: { role: "assistant", model: "claude-haiku-4-5", usage: { input_tokens: 100, output_tokens: 20 } },
      }),
    );

    const result = withEnv({ HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, ".config") }, () => scanClaude({ pricing: { "claude-haiku-4-5": { inputPerMillion: 1, outputPerMillion: 5 } } }));

    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]?.id).toBe("local-session");
    expect(result.sessions[0]?.sourceApp).toBe("Claude Desktop App");
    expect(result.sessions[0]?.detectedSurface).toBe("local_agent");
    expect(result.sessions[0]?.repoRoot).toBe(repo);
  });

  it("infers desktop app metadata from local-agent session paths", () => {
    const home = makeTempDir();
    const repo = makeTempDir();
    fs.mkdirSync(path.join(repo, ".git"));
    const sessionDir = path.join(home, ".config", "Claude", "local-agent-mode-sessions", "local-session-without-entrypoint");
    fs.mkdirSync(sessionDir, { recursive: true });
    fs.writeFileSync(
      path.join(sessionDir, "audit.jsonl"),
      JSON.stringify({
        type: "assistant",
        sessionId: "local-session-without-entrypoint",
        timestamp: "2026-05-18T10:00:00.000Z",
        cwd: repo,
        message: { role: "assistant", model: "claude-haiku-4-5", usage: { input_tokens: 100, output_tokens: 20 } },
      }),
    );

    const result = withEnv({ HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, ".config") }, () => scanClaude({ pricing: { "claude-haiku-4-5": { inputPerMillion: 1, outputPerMillion: 5 } } }));

    expect(result.sessions[0]?.sourceApp).toBe("Claude Desktop App");
    expect(result.sessions[0]?.sourceAppRaw).toBe("local-agent");
    expect(result.sessions[0]?.detectedSurface).toBe("local_agent");
  });

  it("normalizes Claude desktop entrypoints as the desktop app", () => {
    const claudeHome = makeTempDir();
    const projectDir = path.join(claudeHome, "projects", "-tmp-desktop");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "desktop.jsonl"),
      JSON.stringify({
        type: "assistant",
        sessionId: "desktop",
        timestamp: "2026-05-18T10:00:00.000Z",
        cwd: "/tmp/desktop",
        entrypoint: "claude-desktop",
        message: { role: "assistant", model: "claude-haiku-4-5", usage: { input_tokens: 100, output_tokens: 20 } },
      }),
    );

    const result = scanClaude({ claudeHome, pricing: { "claude-haiku-4-5": { inputPerMillion: 1, outputPerMillion: 5 } } });

    expect(result.sessions[0]?.sourceApp).toBe("Claude Desktop App");
    expect(result.sessions[0]?.sourceAppRaw).toBe("claude-desktop");
    expect(result.sessions[0]?.detectedSurface).toBe("local_agent");
  });

  it("does not mark successful tool output as failed just because it mentions errors", () => {
    const claudeHome = makeTempDir();
    const projectDir = path.join(claudeHome, "projects", "-tmp-no-failed-tool");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "tool-result.jsonl"),
      [
        JSON.stringify({ type: "assistant", sessionId: "tool-result", timestamp: "2026-05-18T10:00:00.000Z", message: { role: "assistant", model: "claude-haiku-4-5", usage: { input_tokens: 100, output_tokens: 20 } } }),
        JSON.stringify({ type: "user", sessionId: "tool-result", timestamp: "2026-05-18T10:00:01.000Z", toolUseResult: { content: "No errors found", exit_code: 0 } }),
      ].join("\n"),
    );

    const result = scanClaude({ claudeHome, pricing: { "claude-haiku-4-5": { inputPerMillion: 1, outputPerMillion: 5 } } });

    expect(result.sessions[0]?.failedToolCallCount).toBe(0);
    expect(result.sessions[0]?.commandIssueSeverity).toBe("none");
  });

  it("normalizes Claude VS Code entrypoints as app/surface metadata", () => {
    const claudeHome = makeTempDir();
    const projectDir = path.join(claudeHome, "projects", "-tmp-vscode");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "vscode.jsonl"),
      JSON.stringify({
        type: "assistant",
        sessionId: "vscode",
        timestamp: "2026-05-18T10:00:00.000Z",
        cwd: "/tmp/vscode",
        entrypoint: "claude-vscode",
        message: { role: "assistant", model: "claude-sonnet-4-5", usage: { input_tokens: 100, output_tokens: 20 } },
      }),
    );

    const result = scanClaude({ claudeHome, pricing: { "claude-sonnet-4-5": { inputPerMillion: 3, outputPerMillion: 15 } } });

    expect(result.sessions[0]?.sourceApp).toBe("VS Code");
    expect(result.sessions[0]?.sourceAppRaw).toBe("claude-vscode");
    expect(result.sessions[0]?.detectedSurface).toBe("vscode_extension");
  });

  it("groups Claude sidechain sessions by their entrypoint surface", () => {
    const claudeHome = makeTempDir();
    const projectDir = path.join(claudeHome, "projects", "-tmp-sidechain");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "agent-sidechain.jsonl"),
      JSON.stringify({
        type: "assistant",
        sessionId: "sidechain",
        timestamp: "2026-05-18T10:00:00.000Z",
        cwd: "/tmp/sidechain",
        entrypoint: "claude-vscode",
        isSidechain: true,
        message: { role: "assistant", model: "claude-sonnet-4-5", usage: { input_tokens: 100, output_tokens: 20 } },
      }),
    );

    const result = scanClaude({ claudeHome, pricing: { "claude-sonnet-4-5": { inputPerMillion: 3, outputPerMillion: 15 } } });

    expect(result.sessions[0]?.sourceApp).toBe("VS Code");
    expect(result.sessions[0]?.sourceAppRaw).toBe("claude-vscode");
    expect(result.sessions[0]?.detectedSurface).toBe("vscode_extension");
  });

  it("ignores synthetic zero-usage Claude model markers", () => {
    const claudeHome = makeTempDir();
    const projectDir = path.join(claudeHome, "projects", "-tmp-synthetic");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "synthetic.jsonl"),
      [
        JSON.stringify({ type: "assistant", sessionId: "synthetic", timestamp: "2026-05-18T10:00:00.000Z", message: { role: "assistant", model: "claude-opus-4-7", usage: { input_tokens: 100, output_tokens: 20 } } }),
        JSON.stringify({ type: "assistant", sessionId: "synthetic", timestamp: "2026-05-18T10:01:00.000Z", message: { role: "assistant", model: "<synthetic>", usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 } } }),
      ].join("\n"),
    );

    const result = scanClaude({ claudeHome, pricing: { "claude-opus-4-7": { inputPerMillion: 5, outputPerMillion: 25 } } });

    expect(result.sessions[0]?.model).toBe("claude-opus-4-7");
    expect(result.sessions[0]?.tokenSnapshotCount).toBe(1);
  });

  it("labels synthetic-only Claude sessions as locally unavailable usage", () => {
    const claudeHome = makeTempDir();
    const projectDir = path.join(claudeHome, "projects", "-tmp-synthetic-only");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "synthetic-only.jsonl"),
      [
        JSON.stringify({ type: "user", sessionId: "synthetic-only", timestamp: "2026-05-18T10:00:00.000Z", message: { role: "user", content: "Review this repo" } }),
        JSON.stringify({ type: "assistant", sessionId: "synthetic-only", timestamp: "2026-05-18T10:01:00.000Z", message: { role: "assistant", model: "<synthetic>", usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 } } }),
      ].join("\n"),
    );

    const result = scanClaude({ claudeHome, pricing: {} });

    expect(result.sessions[0]?.model).toBeUndefined();
    expect(result.sessions[0]?.totalTokens).toBe(0);
    expect(result.sessions[0]?.tokenSnapshotCount).toBe(0);
    expect(result.sessions[0]?.warnings).toContain("claude_synthetic_zero_usage");
    expect(result.sessions[0]?.warnings).toContain("missing_token_breakdown");
  });

  it("merges duplicate Claude streaming usage rows with per-field max", () => {
    const claudeHome = makeTempDir();
    const projectDir = path.join(claudeHome, "projects", "-tmp-streaming");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "streaming.jsonl"),
      [
        JSON.stringify({
          type: "assistant",
          sessionId: "streaming",
          timestamp: "2026-05-18T10:00:00.000Z",
          requestId: "req_001",
          message: { role: "assistant", id: "msg_001", model: "claude-sonnet-4-5", usage: { input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 31 } },
        }),
        JSON.stringify({
          type: "assistant",
          sessionId: "streaming",
          timestamp: "2026-05-18T10:00:01.000Z",
          requestId: "req_001",
          message: { role: "assistant", id: "msg_001", model: "claude-sonnet-4-5", usage: { input_tokens: 50, cache_read_input_tokens: 40, output_tokens: 300 } },
        }),
      ].join("\n"),
    );

    const result = scanClaude({ claudeHome, pricing: { "claude-sonnet-4-5": { inputPerMillion: 3, cachedInputPerMillion: 0.3, outputPerMillion: 15 } } });

    expect(result.sessions[0]?.inputTokens).toBe(90);
    expect(result.sessions[0]?.cachedInputTokens).toBe(40);
    expect(result.sessions[0]?.outputTokens).toBe(300);
    expect(result.sessions[0]?.totalTokens).toBe(390);
    expect(result.sessions[0]?.tokenSnapshotCount).toBe(1);
  });

  it("deduplicates resumed Claude usage across files after merging max token fields", () => {
    const claudeHome = makeTempDir();
    const projectDir = path.join(claudeHome, "projects", "-tmp-resumed");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "original.jsonl"),
      JSON.stringify({
        type: "assistant",
        sessionId: "original",
        timestamp: "2026-05-18T10:00:00.000Z",
        requestId: "req_001",
        message: { role: "assistant", id: "msg_001", model: "claude-sonnet-4-5", usage: { input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 31 } },
      }),
    );
    fs.writeFileSync(
      path.join(projectDir, "resumed.jsonl"),
      JSON.stringify({
        type: "assistant",
        sessionId: "resumed",
        timestamp: "2026-05-18T10:01:00.000Z",
        requestId: "req_001",
        message: { role: "assistant", id: "msg_001", model: "claude-sonnet-4-5", usage: { input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 300 } },
      }),
    );

    const result = scanClaude({ claudeHome, pricing: { "claude-sonnet-4-5": { inputPerMillion: 3, cachedInputPerMillion: 0.3, outputPerMillion: 15 } } });

    expect(result.sessions).toHaveLength(2);
    expect(result.sessions.reduce((total, session) => total + session.outputTokens, 0)).toBe(300);
    expect(result.sessions.reduce((total, session) => total + session.tokenSnapshotCount, 0)).toBe(1);
  });

  it("splits multi-day Claude usage into activity-day segments for date parity", () => {
    const claudeHome = makeTempDir();
    const projectDir = path.join(claudeHome, "projects", "-tmp-multi-day");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "multi-day.jsonl"),
      [
        JSON.stringify({
          type: "assistant",
          sessionId: "multi-day",
          timestamp: "2026-05-14T23:59:00.000Z",
          requestId: "req_001",
          message: { role: "assistant", id: "msg_001", model: "claude-sonnet-4-5", usage: { input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 30 } },
        }),
        JSON.stringify({
          type: "assistant",
          sessionId: "multi-day",
          timestamp: "2026-05-15T00:01:00.000Z",
          requestId: "req_002",
          message: { role: "assistant", id: "msg_002", model: "claude-sonnet-4-5", usage: { input_tokens: 40, cache_read_input_tokens: 50, output_tokens: 60 } },
        }),
      ].join("\n"),
    );

    const result = scanClaude({ claudeHome, pricing: { "claude-sonnet-4-5": { inputPerMillion: 3, cachedInputPerMillion: 0.3, outputPerMillion: 15 } } });

    expect(result.sessions).toHaveLength(2);
    expect(result.sessions.map((session) => session.startedAt?.slice(0, 10))).toEqual(["2026-05-14", "2026-05-15"]);
    expect(result.sessions.map((session) => session.totalTokens)).toEqual([60, 150]);
    expect(result.sessions.every((session) => session.warnings.includes("claude_session_split_by_activity_day"))).toBe(true);
  });

  it("counts Claude history entries but does not import history-only sessions", () => {
    const claudeHome = makeTempDir();
    fs.mkdirSync(path.join(claudeHome, "projects"), { recursive: true });
    fs.writeFileSync(
      path.join(claudeHome, "history.jsonl"),
      JSON.stringify({ sessionId: "history-only", timestamp: "2026-05-18T10:00:00.000Z", project: "/tmp/history-only", display: "private prompt text not imported" }),
    );

    const result = scanClaude({ claudeHome, pricing: {} });

    expect(result.sessions).toHaveLength(0);
    expect(result.source.available).toBe(true);
    expect(result.stats.historyEntryCount).toBe(1);
  });

  it("keeps malformed Claude files from crashing the scan", () => {
    const claudeHome = makeTempDir();
    const projectDir = path.join(claudeHome, "projects", "-tmp-malformed");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(path.join(projectDir, "broken.jsonl"), "{not json}\n");

    const result = scanClaude({ claudeHome, pricing: {} });

    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]?.parseStatus).toBe("failed");
    expect(result.stats.malformedFileCount).toBe(1);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("keeps other projects when one folder cannot be read", () => {
    const claudeHome = makeTempDir();
    const projects = path.join(claudeHome, "projects");
    const locked = path.join(projects, "-tmp-a-locked");
    fs.mkdirSync(locked, { recursive: true });
    fs.mkdirSync(path.join(projects, "-tmp-b-open"));
    fs.writeFileSync(path.join(projects, "-tmp-b-open", "s.jsonl"), JSON.stringify({ type: "assistant", sessionId: "s", requestId: "r", message: { id: "m", model: "claude-opus-5-5", usage: { input_tokens: 100, output_tokens: 1 } } }));
    fs.chmodSync(locked, 0);
    try {
      const result = scanClaude({ claudeHome, pricing: defaultPricing });
      expect(result.sessions.map((session) => session.totalTokens)).toEqual([101]);
      expect(result.source.warnings.join()).toContain(locked);
    } finally {
      fs.chmodSync(locked, 0o700);
    }
  });

  it("marks missing token counts as unknown cost", () => {
    const claudeHome = makeTempDir();
    const projectDir = path.join(claudeHome, "projects", "-tmp-no-tokens");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "no-tokens.jsonl"),
      JSON.stringify({ type: "user", sessionId: "no-tokens", timestamp: "2026-05-18T10:00:00.000Z", cwd: "/tmp/no-tokens", message: { role: "user", content: "synthetic prompt" } }),
    );

    const result = scanClaude({ claudeHome, pricing: { "claude-sonnet-4-5": { inputPerMillion: 3, outputPerMillion: 15 } } });

    expect(result.sessions[0]?.totalTokens).toBe(0);
    expect(result.sessions[0]?.estimatedCostUsd).toBeUndefined();
    expect(result.sessions[0]?.warnings).toContain("missing_token_breakdown");
    expect(result.sessions[0]?.warnings).toContain("unknown_pricing");
  });

  it("falls back to the Claude project directory when cwd is absent", () => {
    const claudeHome = makeTempDir();
    const projectDir = path.join(claudeHome, "projects", "-tmp-repospend-fallback");
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "fallback.jsonl"),
      JSON.stringify({ type: "assistant", sessionId: "fallback", timestamp: "2026-05-18T10:00:00.000Z", message: { role: "assistant", model: "claude-haiku-4-5", usage: { input_tokens: 100, output_tokens: 20 } } }),
    );

    const result = scanClaude({ claudeHome, pricing: { "claude-haiku-4-5": { inputPerMillion: 1, outputPerMillion: 5 } } });

    expect(result.sessions[0]?.cwd).toBe(path.join(path.sep, "tmp", "repospend", "fallback"));
    expect(result.sessions[0]?.warnings).toContain("repo_inferred_from_claude_project_dir");
  });
});

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-claude-"));
  tempDirs.push(dir);
  return dir;
}

function withEnv<T>(env: Record<string, string>, callback: () => T): T {
  const previous = new Map(Object.keys(env).map((key) => [key, process.env[key]]));
  try {
    for (const [key, value] of Object.entries(env)) {
      process.env[key] = value;
    }
    return callback();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}


describe("Claude speed-aware costs", () => {
  it("prices Standard and fast turns independently without splitting one same-day session", () => {
    const claudeHome = makeTempDir();
    const project = path.join(claudeHome, "projects", "test"); fs.mkdirSync(project, { recursive: true });
    const rows = ["standard", "fast"].map((speed, index) => ({ type: "assistant", uuid: `speed-${index}`, sessionId: "mixed-speed", timestamp: `2026-09-28T10:00:0${index}.000Z`, cwd: project, message: { id: `message-${index}`, role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "test" }], usage: { input_tokens: 1_000_000, output_tokens: 100_000, speed } } }));
    fs.writeFileSync(path.join(project, "mixed.jsonl"), rows.map(row => JSON.stringify(row)).join("\n"));
    const result = scanClaude({ claudeHome, pricing: defaultPricing });
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]?.estimatedCostUsd).toBe(18);
    expect(result.sessions[0]?.totalTokens).toBe(2_200_000);
    expect(result.sessions[0]?.sourceMetadata?.claude).toMatchObject({ speed: "mixed" });
  });
  it("keeps cost unknown when a fast turn has no published rate", () => {
    const claudeHome = makeTempDir(); const project = path.join(claudeHome, "projects", "test"); fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, "unknown.jsonl"), JSON.stringify({ type: "assistant", timestamp: "2026-09-28T10:00:00Z", message: { role: "assistant", model: "claude-opus-5-6", usage: { input_tokens: 1000, output_tokens: 100, speed: "fast" } } }));
    // Opus 5.6 fast has a price on one Google Cloud platform only, and the transcript does not name the platform.
    expect(scanClaude({ claudeHome, pricing: defaultPricing }).sessions[0]).toMatchObject({ estimatedCostUsd: undefined, warnings: expect.arrayContaining(["unknown_fast_mode_pricing"]) });
    const saved = { ...defaultPricing, "claude-opus-5-6-fast-mode": defaultPricing["claude-opus-5-6-fast-mode-google-cloud"]! };
    expect(scanClaude({ claudeHome, pricing: saved }).sessions[0]?.estimatedCostUsd).toBe(0.012);
  });
  it("keeps the Standard subtotal when only the fast turn has no published rate", () => {
    const claudeHome = makeTempDir(); const project = path.join(claudeHome, "projects", "test"); fs.mkdirSync(project, { recursive: true });
    const rows = ["standard", "fast"].map((speed, index) => ({ type: "assistant", uuid: `u-${index}`, sessionId: "partial-speed", timestamp: `2026-12-20T10:00:0${index}.000Z`, message: { id: `m-${index}`, role: "assistant", model: "claude-opus-5-6", usage: { input_tokens: 100_000, output_tokens: 1_000, speed } } }));
    fs.writeFileSync(path.join(project, "partial.jsonl"), rows.map((row) => JSON.stringify(row)).join("\n"));
    const session = scanClaude({ claudeHome, pricing: defaultPricing }).sessions[0];
    expect(session).toMatchObject({ estimatedCostUsd: 0.42, unpricedTokens: 101_000, totalTokens: 202_000 });
    expect(session?.warnings).toEqual(expect.arrayContaining(["unknown_pricing", "unknown_fast_mode_pricing"]));
    expect(session?.modelUsage?.map((slice) => [slice.model, slice.estimatedCostUsd, slice.unpricedTokens])).toEqual([["claude-opus-5-6", 0.42, undefined], ["claude-opus-5-6-fast-mode", undefined, 101_000]]);
  });
});


describe("Claude fast-mode regression coverage", () => {
  const record = (model: string, speed: string, timestamp = "2026-09-28T10:00:00Z") => ({ type: "assistant", requestId: `${model}-${speed}-${timestamp}`, timestamp, message: { id: `${model}-${speed}-${timestamp}`, role: "assistant", model, usage: { input_tokens: 1_000_000, cache_read_input_tokens: 200_000, cache_creation_input_tokens: 200_000, cache_creation: { ephemeral_5m_input_tokens: 100_000, ephemeral_1h_input_tokens: 100_000 }, output_tokens: 300_000, speed } } });
  const scan = (rows: unknown[]) => {
    const claudeHome = makeTempDir(); const project = path.join(claudeHome, "projects", "test"); fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, "speed.jsonl"), rows.map(row => JSON.stringify(row)).join("\n"));
    return scanClaude({ claudeHome, pricing: defaultPricing }).sessions;
  };
  it("deduplicates dated fast turns and prices both cache TTLs once", () => {
    const fast = record("claude-opus-5-5-20260922", "fast");
    const sessions = scan([fast, fast]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.estimatedCostUsd).toBe(22.68);
    expect(sessions[0]?.totalTokens).toBe(1_700_000);
  });
  it("preserves speed costs across activity days", () => {
    const sessions = scan([record("claude-opus-5-5", "standard", "2026-09-27T10:00:00Z"), record("claude-opus-5-5", "fast")]);
    expect(sessions.map(s => s.estimatedCostUsd)).toEqual([11.34, 22.68]);
  });
  it("uses Standard rates when Opus 4.6 ignores fast speed", () => {
    expect(scan([record("claude-opus-4-6", "fast")])[0]?.estimatedCostUsd).toBe(14.225);
  });
  it("keeps unsupported Sonnet fast requests visibly unpriced", () => {
    const session = scan([record("claude-sonnet-4-5", "fast")])[0];
    expect(session?.estimatedCostUsd).toBeUndefined();
    expect(session?.warnings).toContain("unknown_fast_mode_pricing");
  });
});
