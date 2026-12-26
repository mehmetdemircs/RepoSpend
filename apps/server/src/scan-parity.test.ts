import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import zlib from "node:zlib";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearScanCache, readDashboardData, withLocalData } from "./data.js";

let home: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-parity-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("REPOSPEND_HOME", path.join(home, "repospend"));
  for (const name of ["CLAUDE_CONFIG_DIR", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "COPILOT_OTEL_FILE_EXPORTER_PATH"]) vi.stubEnv(name, "");
  clearScanCache();
});
afterEach(() => {
  clearScanCache();
  vi.unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

function write(relative: string, content: string, modified: string): void {
  const file = path.join(home, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  fs.utimesSync(file, new Date(modified), new Date(modified));
}
const claude = (id: string, day: string) => `${JSON.stringify({ type: "assistant", timestamp: `${day}T10:00:00Z`, sessionId: id, requestId: id, uuid: id, message: { id, model: "claude-opus-5-6", content: [], usage: { input_tokens: 1000, output_tokens: 10 } } })}\n`;
const span = (id: string, day: string, tokens: number) => JSON.stringify({ type: "span", traceId: id, spanId: `${id}-${day}`, name: "chat gpt-4.1", endTime: [Date.parse(`${day}T10:00:00Z`) / 1000, 0], attributes: { "gen_ai.operation.name": "chat", "gen_ai.conversation.id": id, "gen_ai.response.model": "gpt-4.1", "gen_ai.usage.input_tokens": tokens, "gen_ai.usage.output_tokens": 0 } });
const codex = (n: number) => `rollout-2026-12-01T10-00-00-00000000-0000-4000-8000-00000000000${n}.jsonl`;

async function read(...windows: Array<string | undefined>) {
  clearScanCache();
  let last: ReturnType<typeof readDashboardData> | undefined;
  for (const from of windows) {
    const filters = from ? { from } : {};
    last = await withLocalData((raw) => readDashboardData(filters, {}, raw), filters);
  }
  // Everything but the time it was read.
  return JSON.parse(JSON.stringify(last, (name, value: unknown) => name === "lastScannedAt" ? undefined : value)) as NonNullable<typeof last>;
}

it("reports the same sessions and source counts from a narrow scan, a wide one cut down and a refresh", async () => {
  const [old, recent] = ["2026-12-01", "2026-12-15"];
  write(".claude/projects/p/old-ok.jsonl", claude("old-ok", old), `${old}T10:00:00Z`);
  write(".claude/projects/p/old-partial.jsonl", `${claude("old-partial", old)}{damaged\n`, `${old}T10:00:00Z`);
  write(".claude/projects/p/recent-partial.jsonl", `${claude("recent-partial", recent)}{damaged\n`, `${recent}T10:00:00Z`);
  // Damaged before any date: only the file's own time can place these.
  write(".claude/projects/p/old-undated.jsonl", "{damaged\n", `${old}T10:00:00Z`);
  write(".claude/projects/p/recent-undated.jsonl", "{damaged\n", `${recent}T10:00:00Z`);
  write(`.codex/sessions/${codex(1)}`, "{damaged\n", `${old}T10:00:00Z`);
  write(`.codex/sessions/${codex(2)}`, "{damaged\n", `${recent}T10:00:00Z`);
  // One Copilot session across two files, the older one last written before the window.
  write(".copilot/otel/a.jsonl", span("shared", old, 100), `${old}T10:00:00Z`);
  write(".copilot/otel/b.jsonl", span("shared", recent, 20), `${recent}T10:00:00Z`);

  const cold = await read("2026-12-10");
  // A date filter counts only the requests inside it, but the session keeps its real start.
  expect(cold.sessions.filter((session) => session.sourceClient === "copilot")).toEqual([expect.objectContaining({ totalTokens: 20, startedAt: `${old}T10:00:00.000Z` })]);
  expect(cold.sessions.filter((session) => session.sourceClient === "claude").every((session) => session.sourcePath.includes("recent-"))).toBe(true);
  expect(await read(undefined, "2026-12-10")).toEqual(cold);
  expect(await read("2026-11-01", "2026-12-10")).toEqual(cold);
  expect(await read("2026-12-10")).toEqual(cold);
});

// Node.js 22.12-22.14 has no zstd to build the fixture with.
it.skipIf(!zlib.zstdCompressSync)("counts a compressed session behind a stale SQLite row the same from every scan", async () => {
  const usage = { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 100, total_tokens: 1100 };
  const id = codex(1).slice(28, -6);
  const rows = [
    { type: "session_meta", timestamp: "2026-10-01T10:00:00Z", payload: { id, cwd: "/tmp/fictional", source: "cli" } },
    { type: "turn_context", timestamp: "2026-10-01T10:00:00Z", payload: { model: "gpt-6.2-sol" } },
    ...["2026-10-01", "2026-12-15"].map((day) => ({ type: "event_msg", timestamp: `${day}T10:01:00Z`, payload: { type: "token_count", info: { last_token_usage: usage } } })),
  ];
  write(`.codex/sessions/${codex(1)}.zst`, "", "2026-12-20T10:00:00Z");
  fs.writeFileSync(path.join(home, `.codex/sessions/${codex(1)}.zst`), zlib.zstdCompressSync(rows.map((row) => JSON.stringify(row)).join("\n")));
  const db = new DatabaseSync(path.join(home, ".codex", "state_5.sqlite"));
  db.exec("CREATE TABLE threads (id TEXT, rollout_path TEXT, created_at INTEGER, updated_at INTEGER, cwd TEXT, tokens_used INTEGER)");
  const october = Date.parse("2026-10-01T10:02:00Z") / 1000;
  db.prepare("INSERT INTO threads VALUES (?,?,?,?,?,?)").run(id, path.join(home, ".codex/sessions", codex(1)), october, october, "/tmp/fictional", 1100);
  db.close();

  const cold = await read("2026-12-10");
  expect(cold.sessions.map((session) => [session.id, session.totalTokens])).toEqual([[id, 1100]]);
  expect(cold.summary.estimatedCostUsd).toBeGreaterThan(0);
  expect(await read(undefined, "2026-12-10")).toEqual(cold);
  expect(await read("2026-09-01", "2026-12-10")).toEqual(cold);
  expect((await read("2026-12-17")).sessions).toEqual([]);
  expect((await read(undefined, "2026-12-17")).sessions).toEqual([]);
});

it.skipIf(!zlib.zstdCompressSync)("names a subagent's app and a damaged copy the same from every scan", async () => {
  const usage = { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 100, total_tokens: 1100 };
  const transcript = (id: string, day: string, turns: number, originator?: string) => [
    { type: "session_meta", timestamp: `${day}T10:00:00Z`, payload: { id, cwd: "/tmp/fictional", source: "cli", originator } },
    { type: "turn_context", timestamp: `${day}T10:00:00Z`, payload: { model: "gpt-6.2-sol" } },
    ...Array.from({ length: turns }, () => ({ type: "event_msg", timestamp: `${day}T10:01:00Z`, payload: { type: "token_count", info: { last_token_usage: usage } } })),
  ].map((row) => JSON.stringify(row)).join("\n");
  const id = (n: number) => codex(n).slice(28, -6);
  const [old, recent] = ["2026-12-01", "2026-12-15"];
  const db = (fs.mkdirSync(path.join(home, ".codex")), new DatabaseSync(path.join(home, ".codex", "state_5.sqlite")));
  db.exec("CREATE TABLE threads (id TEXT, rollout_path TEXT, created_at INTEGER, updated_at INTEGER, cwd TEXT, tokens_used INTEGER, source TEXT, thread_source TEXT)");
  const thread = (n: number, day: string, source: string, kind = "user") => db.prepare("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)").run(id(n), path.join(home, ".codex/sessions", codex(n)), Date.parse(`${day}T10:00:00Z`) / 1000, Date.parse(`${day}T10:02:00Z`) / 1000, "/tmp/fictional", 1100, source, kind);
  const child = (parent: number) => JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: id(parent), depth: 1, agent_role: "explorer" } } });
  // 1 started 2 before the window. Only its transcript, compressed since, says it ran in the desktop app.
  thread(1, old, "vscode");
  write(`.codex/sessions/${codex(1)}.zst`, "", `${old}T10:00:00Z`);
  fs.writeFileSync(path.join(home, `.codex/sessions/${codex(1)}.zst`), zlib.zstdCompressSync(transcript(id(1), old, 1, "Codex Desktop")));
  fs.utimesSync(path.join(home, `.codex/sessions/${codex(1)}.zst`), new Date(old), new Date(old));
  thread(2, recent, child(1), "subagent");
  write(`.codex/sessions/${codex(2)}`, transcript(id(2), recent, 1), `${recent}T10:00:00Z`);
  // 3 is old and 4 recent. Both have an intact copy next to a damaged one that yields more tokens.
  for (const [n, day] of [[3, old], [4, recent]] as const) {
    thread(n, day, "cli");
    write(`.codex/sessions/${codex(n)}`, transcript(id(n), day, 1), `${day}T10:00:00Z`);
    fs.writeFileSync(path.join(home, `.codex/sessions/${codex(n)}.zst`), Buffer.concat([zlib.zstdCompressSync(`${transcript(id(n), day, 50)}\n`), zlib.zstdCompressSync("tail").subarray(0, 6)]));
    fs.utimesSync(path.join(home, `.codex/sessions/${codex(n)}.zst`), new Date(`${day}T10:00:00Z`), new Date(`${day}T10:00:00Z`));
  }
  db.close();

  const cold = await read("2026-12-10");
  expect(cold.sessions.map((session) => [session.id, session.totalTokens, session.parseStatus]).sort()).toEqual([[id(2), 1100, "ok"], [id(4), 1100, "ok"]]);
  expect(cold.sessions.find((session) => session.id === id(2))!.surfaceReason).toContain(`parent thread ${id(1)}`);
  const all = await read(undefined);
  const app = (data: typeof all, n: number) => data.sessions.find((session) => session.id === id(n))!.sourceApp;
  expect(app(cold, 2)).toBe(app(all, 1));
  const damaged = ({ sources }: typeof all) => sources.find((source) => source.id === "codex")!.warnings.filter((warning) => warning.startsWith("Unable to decompress"));
  expect(damaged(all)).toHaveLength(2);
  expect(damaged(cold)).toEqual([expect.stringContaining(codex(4))]);
  expect(await read(undefined, "2026-12-10")).toEqual(cold);
  expect(await read("2026-11-01", "2026-12-10")).toEqual(cold);
});

it("reports the same Gemini, Cursor and Antigravity diagnostics from every scan", async () => {
  const [old, recent] = ["2026-12-01", "2026-12-15"];
  write("repospend/config.json", JSON.stringify({ experimentalSources: { cursor: true } }), recent);
  const gemini = (day: string, sessionId: string, id: string) => JSON.stringify({ sessionId, projectHash: "p", startTime: `${day}T10:00:00Z`, lastUpdated: `${day}T10:05:00Z`, messages: [{ id, timestamp: `${day}T10:01:00Z`, type: "gemini", content: "", model: "gemini-4-neon", tokens: { input: 1000, output: 10, cached: 0, thoughts: 0, tool: 0, total: 1010 } }] });
  // One session across two files, and a damaged file on each side of the window.
  write(".gemini/tmp/p/chats/session-a.json", gemini(old, "shared", "m1"), old);
  write(".gemini/tmp/p/chats/session-b.json", gemini(recent, "shared", "m2"), recent);
  write(".gemini/tmp/p/chats/session-c.json", "{damaged", old);
  write(".gemini/tmp/p/chats/session-d.json", "{damaged", recent);
  const cursor = (day: string, conversationId: string) => `${JSON.stringify({ role: "assistant", conversationId, timestamp: `${day}T10:00:00Z`, model: "claude-haiku-4-5", usage: { inputTokens: 100, outputTokens: 10 } })}\n{damaged\n`;
  write(".cursor/projects/p/agent-transcripts/a/a.jsonl", cursor(old, "a"), old);
  write(".cursor/projects/p/agent-transcripts/b/b.jsonl", cursor(recent, "b"), recent);
  write(".cursor/old.vscdb", "not sqlite", old);
  write(".gemini/antigravity-cli/conversations/old.db", "not sqlite", old);
  write(".gemini/antigravity-cli/conversations/recent.db", "not sqlite", recent);

  const cold = await read("2026-12-10");
  const stats = (sourceId: string) => cold.sourceStats.find((source) => source.sourceId === sourceId);
  expect(stats("gemini-cli")).toMatchObject({ sessionFileCount: 4, malformedFileCount: 2, sessionsImported: 1 });
  expect(stats("cursor")).toMatchObject({ sessionFileCount: 2, databaseFileCount: 1, sessionsImported: 1, malformedFileCount: 1 });
  expect(stats("antigravity")).toMatchObject({ unreadableFileCount: 2 });
  expect(await read(undefined, "2026-12-10")).toEqual(cold);
  expect(await read("2026-11-01", "2026-12-10")).toEqual(cold);
});

it("counts a Claude message copied into a resumed transcript once, in any window", async () => {
  const row = (id: string, time: string, sessionId: string) => claude(id, "x").replace("xT10:00:00Z", time).replace(`"sessionId":"${id}"`, `"sessionId":"${sessionId}"`);
  const [before, early, late] = ["2026-12-01T10:00:00Z", "2026-12-15T08:00:00Z", "2026-12-15T12:00:00Z"];
  write(".claude/projects/p/original.jsonl", row("m1", before, "original") + row("m2", early, "original"), early);
  write(".claude/projects/p/resumed.jsonl", row("m1", before, "resumed") + row("m2", early, "resumed") + row("m3", late, "resumed"), late);
  // Unrelated sessions keep their plain ID, also when one message was logged again after midnight.
  write(".claude/projects/p/plain.jsonl", row("m4", late, "plain"), late);
  write(".claude/projects/p/repeated.jsonl", row("m5", "2026-12-15T23:59:59Z", "repeated") + row("m5", "2026-12-16T00:00:01Z", "repeated"), "2026-12-16T00:00:01Z");
  // The second window leaves the original out by file time, so the resumed file is the only one holding m1 and m2.
  const figures = ({ sessions }: Awaited<ReturnType<typeof read>>) => sessions.map(({ id, totalTokens, estimatedCostUsd }) => ({ id, totalTokens, estimatedCostUsd }));
  for (const [from, tokens] of [["2026-12-15", 4040], ["2026-12-15T10:00:00Z", 3030]] as const) {
    const cold = await read(from);
    expect(cold.summary.totalTokens, from).toBe(tokens);
    expect(cold.sessions.map((session) => session.id).filter((id) => !id.startsWith("original")).sort()).toEqual(["plain", "repeated", "resumed#2026-12-15#claude-opus-5-6"]);
    const cut = await read(undefined, from);
    expect(figures(cut), from).toEqual(figures(cold));
    // Starting partway through a day, message counts and duration still cover the part of that day held by this file.
    if (from.length === 10) expect(cut).toEqual(cold);
  }
  const all = await read(undefined);
  expect(all.summary.totalTokens).toBe(5050);
  expect(all.sessions.map((session) => session.id).sort()).toEqual(["original#2026-12-01#claude-opus-5-6", "original#2026-12-15#claude-opus-5-6", "plain", "repeated", "resumed#2026-12-15#claude-opus-5-6"]);
});

it("picks between renamed and archived copies of a session before applying the window", async () => {
  const usage = { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 100, total_tokens: 1100 };
  const transcript = (id: string, day: string, turns: number) => [
    { type: "session_meta", timestamp: `${day}T10:00:00Z`, payload: { id, cwd: "/tmp/fictional", source: "cli" } },
    { type: "turn_context", timestamp: `${day}T10:00:00Z`, payload: { model: "gpt-6.2-sol" } },
    ...Array.from({ length: turns }, () => ({ type: "event_msg", timestamp: `${day}T10:01:00Z`, payload: { type: "token_count", info: { last_token_usage: usage } } })),
  ].map((row) => JSON.stringify(row)).join("\n");
  const id = (n: number) => codex(n).slice(28, -6);
  const [old, recent] = ["2026-12-01", "2026-12-15"];
  // 1: the original is older and holds more usage than its recent renamed copy.
  write(`.codex/sessions/${codex(1)}`, transcript(id(1), old, 5), `${old}T10:00:00Z`);
  write(".codex/sessions/copy-1.jsonl", transcript(id(1), recent, 1), `${recent}T10:00:00Z`);
  // 2: the recent copy holds more, and 3 has its most complete copy renamed in the archive.
  write(`.codex/sessions/${codex(2)}`, transcript(id(2), old, 1), `${old}T10:00:00Z`);
  write(".codex/sessions/copy-2.jsonl", transcript(id(2), recent, 3), `${recent}T10:00:00Z`);
  write(`.codex/sessions/${codex(3)}`, transcript(id(3), recent, 1), `${recent}T10:00:00Z`);
  write(".codex/archived_sessions/backup.jsonl", transcript(id(3), recent, 4), `${old}T10:00:00Z`);
  // 4: only the renamed archived copy was written inside the window.
  write(`.codex/sessions/${codex(4)}`, transcript(id(4), old, 1), `${old}T10:00:00Z`);
  write(".codex/archived_sessions/backup-4.jsonl", transcript(id(4), recent, 2), `${recent}T10:00:00Z`);

  const cold = await read("2026-12-10");
  expect(cold.sessions.map((session) => [session.id, session.totalTokens]).sort()).toEqual([[id(2), 3300], [id(3), 4400], [id(4), 2200]]);
  expect(await read(undefined, "2026-12-10")).toEqual(cold);
  expect(await read("2026-11-01", "2026-12-10")).toEqual(cold);
  expect((await read(undefined)).sessions.map((session) => [session.id, session.totalTokens]).sort()).toEqual([[id(1), 5500], [id(2), 3300], [id(3), 4400], [id(4), 2200]]);
});

it("names the Claude service tier of the window, whatever was scanned before", async () => {
  const [old, recent] = ["2026-12-01", "2026-12-15"];
  const tiered = (id: string, day: string, tier: string) => claude(id, day).replace('"usage":{', `"usage":{"service_tier":"${tier}",`);
  write(".claude/projects/p/old.jsonl", tiered("old", old, "priority"), `${old}T10:00:00Z`);
  write(".claude/projects/p/recent.jsonl", tiered("recent", recent, "standard"), `${recent}T10:00:00Z`);
  const tiers = ({ sources, sourceStats }: Awaited<ReturnType<typeof read>>) => [sources.find((source) => source.id === "claude")!, sourceStats.find((source) => source.sourceId === "claude")!].map((item) => item.serviceTier);
  const cold = await read("2026-12-10");
  expect(tiers(cold)).toEqual(["standard", "standard"]);
  expect(tiers(await read(undefined))).toEqual(["mixed", "mixed"]);
  expect(await read(undefined, "2026-12-10")).toEqual(cold);
  // No Claude session in the window, so no tier either.
  expect(tiers(await read(undefined, "2026-12-20"))).toEqual([undefined, undefined]);
});

it.each([false, true])("counts an old renamed session whose archived copy is recent the same from every scan (SQLite: %s)", async (state) => {
  const usage = { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 100, total_tokens: 1100 };
  const transcript = (id: string, day: string, turns: number) => [
    { type: "session_meta", timestamp: `${day}T10:00:00Z`, payload: { id, cwd: "/tmp/fictional", source: "cli" } },
    { type: "turn_context", timestamp: `${day}T10:00:00Z`, payload: { model: "gpt-6.2-sol" } },
    ...Array.from({ length: turns }, () => ({ type: "event_msg", timestamp: `${day}T10:01:00Z`, payload: { type: "token_count", info: { last_token_usage: usage } } })),
  ].map((row) => JSON.stringify(row)).join("\n");
  const id = (n: number) => codex(n).slice(28, -6);
  const [old, recent] = ["2026-12-01", "2026-12-15"];
  const active = (name: string, n: number, turns: number) => write(`.codex/sessions/${name}`, transcript(id(n), old, turns), `${old}T10:00:00Z`);
  const archived = (name: string, n: number, turns: number, day = recent) => write(`.codex/archived_sessions/${name}`, transcript(id(n), day, turns), `${day}T10:00:00Z`);
  // The recent archived copy is the complete one, under its own name or another.
  active("one.jsonl", 1, 1); archived(codex(1), 1, 3);
  active("two.jsonl", 2, 1); archived("backup-2.jsonl", 2, 4);
  // Never in the database below.
  active("seven.jsonl", 7, 1); archived(codex(7), 7, 2);
  // The old active copy is the complete one, so the session ended before the window.
  active("three.jsonl", 3, 5); archived(codex(3), 3, 1);
  // Both old, and copies of a session found only in the archive, under any name.
  active("four.jsonl", 4, 1); archived(codex(4), 4, 2, old);
  archived(codex(5), 5, 7); archived("backup-5.jsonl", 5, 8); archived(codex(6), 6, 9);
  if (state) {
    const db = new DatabaseSync(path.join(home, ".codex", "state_5.sqlite"));
    db.exec("CREATE TABLE threads (id TEXT, rollout_path TEXT, created_at INTEGER, updated_at INTEGER, cwd TEXT, tokens_used INTEGER)");
    // Codex still lists 1, at a path that is gone. The others are not in its database.
    db.prepare("INSERT INTO threads VALUES (?,?,?,?,?,?)").run(id(1), path.join(home, ".codex/sessions", codex(1)), Date.parse(old) / 1000, Date.parse(old) / 1000, "/tmp/fictional", 1100);
    db.close();
  }
  const totals = ({ sessions }: Awaited<ReturnType<typeof read>>) => sessions.map((session) => [session.id, session.totalTokens]).sort();
  const cold = await read("2026-12-10");
  expect(totals(cold)).toEqual([[id(1), 3300], [id(2), 4400], [id(7), 2200]]);
  expect(await read(undefined, "2026-12-10")).toEqual(cold);
  expect(await read("2026-11-01", "2026-12-10")).toEqual(cold);
  expect(totals(await read(undefined))).toEqual([[id(1), 3300], [id(2), 4400], [id(3), 5500], [id(4), 2200], [id(7), 2200]]);
});
