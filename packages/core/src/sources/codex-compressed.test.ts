import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultPricing } from "../pricing.js";
import { cacheCodexSessions, scanCodex } from "./codex.js";
import { scanAllUsageSources } from "./index.js";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let home: string;
let codexHome: string;
const original = process.env.REPOSPEND_HOME;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-zst-"));
  codexHome = path.join(home, "codex");
  fs.mkdirSync(path.join(codexHome, "sessions"), { recursive: true });
  process.env.REPOSPEND_HOME = path.join(home, "repospend");
});
afterEach(() => {
  if (original === undefined) delete process.env.REPOSPEND_HOME;
  else process.env.REPOSPEND_HOME = original;
  fs.rmSync(home, { recursive: true, force: true });
});

function transcript(id: string, turns = 2): string {
  const at = (n: number) => new Date(Date.UTC(2026, 11, 15, 10, n)).toISOString();
  const usage = (n: number) => ({ input_tokens: 1000 * n, cached_input_tokens: 400 * n, output_tokens: 100 * n, total_tokens: 1100 * n });
  return [
    { type: "session_meta", timestamp: at(0), payload: { id, cwd: "/tmp/fictional", model_provider: "openai", source: "cli" } },
    { type: "turn_context", timestamp: at(0), payload: { model: "gpt-6.2-sol", effort: "high" } },
    { type: "event_msg", timestamp: at(0), payload: { type: "user_message", message: "Fictional prompt" } },
    { type: "response_item", timestamp: at(0), payload: { type: "function_call", name: "exec_command", call_id: "c1", arguments: "{\"cmd\":\"pnpm test\"}" } },
    { type: "response_item", timestamp: at(0), payload: { type: "function_call_output", call_id: "c1", output: `Process exited with code 1\n${"é".repeat(40_000)}` } },
    ...Array.from({ length: turns }, (_, i) => ({ type: "event_msg", timestamp: at(i + 1), payload: { type: "token_count", info: { last_token_usage: usage(1), total_token_usage: usage(i + 1) } } })),
  ].map((record) => JSON.stringify(record)).join("\n") + "\n";
}
const file = (name: string) => path.join(codexHome, "sessions", name);
const rollout = (n: number) => `rollout-2026-12-15T10-00-00-${uuid(n)}.jsonl`;
function writeState(rows: Array<{ id: string; rollout: string; tokens?: number; updated?: string }>) {
  const db = new DatabaseSync(path.join(codexHome, "state_5.sqlite"));
  db.exec("CREATE TABLE threads (id TEXT, rollout_path TEXT, created_at INTEGER, updated_at INTEGER, cwd TEXT, tokens_used INTEGER)");
  for (const row of rows) {
    const at = Date.parse(row.updated ?? "2026-12-15T10:05:00Z") / 1000;
    db.prepare("INSERT INTO threads VALUES (?,?,?,?,?,?)").run(row.id, row.rollout, at - 60, at, "/tmp/fictional", row.tokens ?? 2200);
  }
  db.close();
}
const scan = async (scanWindow?: { fromMs: number }) => scanAllUsageSources({ partition: "codex", codexHome, pricing: defaultPricing, ...(scanWindow ? { scanWindow } : {}) });

// Node.js 22.12-22.14 has no zstd to build the fixtures with.
describe.skipIf(!zlib.zstdCompressSync)("compressed Codex sessions", () => {
  it("matches the plain transcript exactly, including cost, requests and signals", async () => {
    fs.writeFileSync(file(rollout(1)), transcript(uuid(1)));
    const plain = scanCodex({ codexHome, pricing: defaultPricing }).sessions[0]!;
    fs.rmSync(file(rollout(1)));
    fs.writeFileSync(file(`${rollout(1)}.zst`), zlib.zstdCompressSync(transcript(uuid(1))));
    const compressed = (await scan()).sessions[0]!;
    expect({ ...compressed, sourcePath: "" }).toEqual({ ...plain, sourcePath: "" });
    expect(compressed).toMatchObject({ totalTokens: 2200, tokenAggregationMethod: "delta_sum", parseStatus: "ok", importantCommandFailures: 1 });
    expect(compressed.estimatedCostUsd).toBeGreaterThan(0);
    expect(compressed.pricingRequests?.[0]?.signals).toMatchObject({ large: 1, effort: "high" });
  });

  it("follows stale SQLite paths to the compressed or archived copy and counts each session once", async () => {
    fs.writeFileSync(file(`${rollout(1)}.zst`), zlib.zstdCompressSync(transcript(uuid(1))));
    // Both copies exist while Codex compresses a session.
    fs.writeFileSync(file(rollout(2)), transcript(uuid(2)));
    fs.writeFileSync(file(`${rollout(2)}.zst`), zlib.zstdCompressSync(transcript(uuid(2))));
    fs.mkdirSync(path.join(codexHome, "archived_sessions"));
    fs.writeFileSync(path.join(codexHome, "archived_sessions", `${rollout(3)}.zst`), zlib.zstdCompressSync(transcript(uuid(3))));
    writeState([1, 2, 3, 4].map((n) => ({ id: uuid(n), rollout: file(rollout(n)) })));
    const { sessions } = await scan();
    expect(sessions.map((session) => [session.id, session.totalTokens, session.estimatedCostUsd !== undefined])).toEqual([
      [uuid(1), 2200, true], [uuid(2), 2200, true], [uuid(3), 2200, true], [uuid(4), 2200, false],
    ]);
    // A transcript that is really gone stays visible with its recorded total and no invented cost.
    expect(sessions[3]!.warnings).toContain("missing_token_breakdown");
    expect(sessions[3]!.sourcePath).toBe(file(rollout(4)));
  });

  it("places a thread by its recorded activity, not a stale SQLite row or a file time that compression refreshed", async () => {
    const zst = (n: number, content: string) => fs.writeFileSync(file(`${rollout(n)}.zst`), zlib.zstdCompressSync(content));
    zst(1, transcript(uuid(1)));
    zst(2, transcript(uuid(2)).replaceAll("2026-12-15", "2026-10-01"));
    // Not written since the window began, so its content is never needed.
    zst(3, transcript(uuid(3)));
    fs.utimesSync(file(`${rollout(3)}.zst`), new Date("2026-10-02"), new Date("2026-10-02"));
    // A copy under another name, for a thread whose own file is gone.
    fs.writeFileSync(file("renamed.jsonl"), transcript(uuid(4)));
    writeState([1, 2, 3, 4].map((n) => ({ id: uuid(n), rollout: file(rollout(n)), updated: "2026-10-01T10:05:00Z" })));
    const offered: string[] = [];
    const { sessions } = await scanAllUsageSources({ partition: "codex", codexHome, pricing: defaultPricing, scanWindow: { fromMs: Date.parse("2026-12-10T00:00:00Z") } }, async (files) => { offered.push(...files); });
    expect(sessions.map((session) => [session.id, session.totalTokens, session.endedAt?.slice(0, 10)])).toEqual([[uuid(1), 2200, "2026-12-15"], [uuid(4), 2200, "2026-12-15"]]);
    expect(offered).not.toContain(file(`${rollout(3)}.zst`));
  });

  it("uses a complete archived copy instead of a cut-short active one, with or without SQLite", async () => {
    fs.mkdirSync(path.join(codexHome, "archived_sessions"));
    const archive = path.join(codexHome, "archived_sessions", `${rollout(1)}.zst`);
    fs.writeFileSync(archive, zlib.zstdCompressSync(transcript(uuid(1), 5)));
    fs.writeFileSync(file(rollout(1)), transcript(uuid(1), 1));
    for (const threads of [false, true]) {
      if (threads) writeState([{ id: uuid(1), rollout: file(rollout(1)) }]);
      const { sessions } = await scan();
      expect(sessions.map((session) => [session.id, session.totalTokens, session.sourcePath])).toEqual([[uuid(1), 5500, archive]]);
    }
  });

  it("reports damaged files, keeps readable records and does not cache the failure", async () => {
    const whole = zlib.zstdCompressSync(transcript(uuid(1), 5));
    fs.writeFileSync(file(`${rollout(1)}.zst`), Buffer.concat([whole, Buffer.from("not a zstd frame")]).subarray(0, whole.length - 3));
    const damaged = await scan();
    expect(damaged.sessions[0]!.parseErrors?.some((error) => error.startsWith("unable_to_read_session_file:"))).toBe(true);
    expect(damaged.sourceStats[0]).toMatchObject({ unreadableFileCount: 1, parseFailureCount: 1 });
    const stat = fs.statSync(file(`${rollout(1)}.zst`));
    fs.writeFileSync(file(`${rollout(1)}.zst`), whole);
    fs.truncateSync(file(`${rollout(1)}.zst`), whole.length);
    fs.utimesSync(file(`${rollout(1)}.zst`), stat.atime, stat.mtime);
    expect((await scan()).sessions[0]).toMatchObject({ parseStatus: "ok", totalTokens: 5500 });
  });

  it("reads the plain copy, once and with a warning, when a newer compressed one is damaged", async () => {
    const whole = zlib.zstdCompressSync(transcript(uuid(1), 5));
    fs.writeFileSync(file(rollout(1)), transcript(uuid(1), 4));
    fs.writeFileSync(file(`${rollout(1)}.zst`), whole.subarray(0, whole.length - 3));
    fs.utimesSync(file(rollout(1)), new Date("2026-12-15T11:00:00Z"), new Date("2026-12-15T11:00:00Z"));
    for (const threads of [false, true]) {
      if (threads) writeState([{ id: uuid(1), rollout: file(rollout(1)) }]);
      const result = await scan();
      expect(result.sessions).toHaveLength(1);
      expect(result.sessions[0]).toMatchObject({ totalTokens: 4400, parseStatus: "ok", sourcePath: file(rollout(1)) });
      expect(result.sources[0]!.warnings.filter((warning) => warning.startsWith("Unable to decompress"))).toHaveLength(1);
    }
  });

  it("never prefers a damaged copy to an intact one, however many tokens it yields", async () => {
    // A complete first frame and a cut second one: everything in the first is decoded before the damage shows.
    const damaged = Buffer.concat([zlib.zstdCompressSync(transcript(uuid(1), 60)), zlib.zstdCompressSync("tail").subarray(0, 6)]);
    const warnings = (result: Awaited<ReturnType<typeof scan>>) => result.sources[0]!.warnings.filter((warning) => warning.startsWith("Unable to decompress"));
    for (const name of [`${rollout(1)}.zst`, "renamed.jsonl.zst"]) for (const threads of [false, true]) {
      fs.writeFileSync(file(rollout(1)), transcript(uuid(1), 2));
      fs.writeFileSync(file(name), damaged);
      fs.rmSync(path.join(codexHome, "state_5.sqlite"), { force: true });
      if (threads) writeState([{ id: uuid(1), rollout: file(rollout(1)) }]);
      const both = await scan();
      expect(both.sessions.map((session) => [session.totalTokens, session.parseStatus, session.sourcePath]), `${name} ${threads}`).toEqual([[2200, "ok", file(rollout(1))]]);
      expect(warnings(both)).toEqual([expect.stringContaining(file(name))]);
      expect(both.sessions[0]!.warnings).toContain(`codex_damaged_copy_skipped:${file(name)}`);
      // On its own the damaged copy still recovers its turns, marked incomplete.
      fs.rmSync(file(rollout(1)));
      const alone = await scan();
      expect(alone.sessions.map((session) => [session.totalTokens, session.parseStatus])).toEqual([[66_000, "partial"]]);
      expect(alone.sourceStats[0]).toMatchObject({ unreadableFileCount: 1 });
      expect(warnings(alone)).toEqual([]);
      fs.rmSync(file(name));
    }
  });

  it("reads the more complete copy, whichever is newer or compressed", async () => {
    const times = [new Date("2026-12-15T11:00:00Z"), new Date("2026-12-15T12:00:00Z")];
    for (const [plainTurns, compressedTurns] of [[2, 5], [5, 2]] as const) for (const plainNewer of [true, false]) for (const threads of [false, true]) {
      fs.writeFileSync(file(rollout(1)), transcript(uuid(1), plainTurns));
      fs.writeFileSync(file(`${rollout(1)}.zst`), zlib.zstdCompressSync(transcript(uuid(1), compressedTurns)));
      fs.utimesSync(file(rollout(1)), times[Number(plainNewer)]!, times[Number(plainNewer)]!);
      fs.utimesSync(file(`${rollout(1)}.zst`), times[Number(!plainNewer)]!, times[Number(!plainNewer)]!);
      fs.rmSync(path.join(codexHome, "state_5.sqlite"), { force: true });
      if (threads) writeState([{ id: uuid(1), rollout: file(rollout(1)) }]);
      const { sessions } = await scan();
      expect(sessions.map((session) => session.totalTokens), JSON.stringify({ plainTurns, plainNewer, threads })).toEqual([5500]);
      expect(sessions[0]!.estimatedCostUsd).toBeGreaterThan(0);
    }
  });

  it("uses a renamed copy for the thread it belongs to and keeps the thread's details", async () => {
    // A copy named outside the rollout pattern, more complete than the one Codex still points to.
    fs.writeFileSync(file(rollout(1)), transcript(uuid(1), 1));
    fs.writeFileSync(file("my-backup.jsonl"), transcript(uuid(1), 4));
    writeState([{ id: uuid(1), rollout: file(rollout(1)), tokens: 4400 }]);
    const { sessions } = await scan();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ id: uuid(1), totalTokens: 4400, cwd: "/tmp/fictional", sourcePath: file("my-backup.jsonl") });
    fs.rmSync(path.join(codexHome, "state_5.sqlite"));
    fs.rmSync(file("my-backup.jsonl"));
    fs.writeFileSync(file(rollout(1)), transcript(uuid(1), 4));
    expect((await scan()).sessions[0]!.estimatedCostUsd).toBe(sessions[0]!.estimatedCostUsd);
  });

  it("uses a renamed archived copy of a known session and never lists one of its own", async () => {
    const archive = (name: string) => path.join(codexHome, "archived_sessions", name);
    fs.mkdirSync(archive(""));
    // Active under its own name, active only under another name, and known only from SQLite.
    fs.writeFileSync(file(rollout(1)), transcript(uuid(1), 1));
    fs.writeFileSync(archive("backup.jsonl.zst"), zlib.zstdCompressSync(transcript(uuid(1), 5)));
    fs.writeFileSync(file("renamed.jsonl"), transcript(uuid(2), 1));
    fs.writeFileSync(archive(`${rollout(2)}.zst`), zlib.zstdCompressSync(transcript(uuid(2), 4)));
    fs.writeFileSync(archive("thread.jsonl"), transcript(uuid(3), 3));
    // No session folder file and no thread: only in the archive, so not counted.
    fs.writeFileSync(archive("other.jsonl"), transcript(uuid(4), 9));
    fs.writeFileSync(archive(`${rollout(5)}.zst`), zlib.zstdCompressSync(transcript(uuid(5), 9)));
    fs.writeFileSync(archive("damaged.jsonl.zst"), "not zstd");
    const totals = async (window?: { fromMs: number }) => (await scan(window)).sessions.map((session) => [session.id, session.totalTokens]).sort();
    const withoutState = await scan();
    expect(withoutState.sessions.map((session) => [session.id, session.totalTokens]).sort()).toEqual([[uuid(1), 5500], [uuid(2), 4400]]);
    expect(withoutState.sourceStats[0]).toMatchObject({ sessionFileCount: 2 });
    writeState([1, 3].map((n) => ({ id: uuid(n), rollout: file(rollout(n)), tokens: 1100 })));
    const known = [[uuid(1), 5500], [uuid(2), 4400], [uuid(3), 3300]];
    expect(await totals()).toEqual(known);
    // Copies untouched since the window began still complete a session inside it.
    for (const name of ["backup.jsonl.zst", `${rollout(2)}.zst`, "thread.jsonl"]) fs.utimesSync(archive(name), new Date("2026-11-01"), new Date("2026-11-01"));
    expect(await totals({ fromMs: Date.parse("2026-12-10") })).toEqual(known);
  });

  it("does not read old transcripts named after other sessions for a narrow window", async () => {
    for (const [n, modified] of [[1, "2026-12-15"], [2, "2026-10-01"]] as const) {
      fs.writeFileSync(file(rollout(n)), transcript(uuid(n)));
      fs.utimesSync(file(rollout(n)), new Date(modified), new Date(modified));
    }
    fs.writeFileSync(file("renamed.jsonl"), transcript(uuid(1), 1));
    const helper = vi.fn(async (files: string[]) => cacheCodexSessions(files));
    await scanAllUsageSources({ partition: "codex", codexHome, pricing: defaultPricing, scanWindow: { fromMs: Date.parse("2026-12-10") } }, helper);
    expect(helper.mock.calls[0]![0].sort()).toEqual([file("renamed.jsonl"), file(rollout(1))].sort());
    const cached = fs.readdirSync(path.join(home, "repospend", "cache"), { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".json"));
    expect(cached).toHaveLength(2);
  });

  it("prefers the plain copy on a Node.js version without zstd", async () => {
    fs.writeFileSync(file(rollout(1)), transcript(uuid(1)));
    fs.writeFileSync(file(`${rollout(1)}.zst`), zlib.zstdCompressSync(transcript(uuid(1))));
    fs.utimesSync(file(rollout(1)), new Date("2026-12-15T11:00:00Z"), new Date("2026-12-15T11:00:00Z"));
    const property = Object.getOwnPropertyDescriptor(zlib, "createZstdDecompress")!;
    Object.defineProperty(zlib, "createZstdDecompress", { configurable: true, value: undefined });
    const old = await scan().finally(() => Object.defineProperty(zlib, "createZstdDecompress", property));
    expect(old.sessions).toHaveLength(1);
    expect(old.sessions[0]).toMatchObject({ totalTokens: 2200, parseStatus: "ok" });
  });

  it("counts renamed copies of one session once, keeping the most complete", async () => {
    fs.writeFileSync(file("a-renamed.jsonl"), transcript(uuid(1), 1));
    fs.writeFileSync(file(`${rollout(1)}.zst`), zlib.zstdCompressSync(transcript(uuid(1), 3)));
    fs.writeFileSync(file("z-renamed.jsonl"), `${transcript(uuid(1), 3)}{damaged`);
    fs.writeFileSync(file(rollout(2)), transcript(uuid(2)));
    const { sessions } = await scan();
    expect(sessions.map((session) => [session.id, session.totalTokens]).sort()).toEqual([[uuid(1), 3300], [uuid(2), 2200]]);
    expect(sessions.find((session) => session.id === uuid(1))!.sourcePath).toBe(file(`${rollout(1)}.zst`));
  });

  it("explains how to read compressed sessions on a Node.js version without zstd", async () => {
    fs.writeFileSync(file(`${rollout(1)}.zst`), zlib.zstdCompressSync(transcript(uuid(1))));
    writeState([{ id: uuid(1), rollout: file(rollout(1)) }]);
    const property = Object.getOwnPropertyDescriptor(zlib, "createZstdDecompress")!;
    Object.defineProperty(zlib, "createZstdDecompress", { configurable: true, value: undefined });
    const old = await scan().finally(() => Object.defineProperty(zlib, "createZstdDecompress", property));
    expect(old.sources[0]!.warnings.join("\n")).toMatch(/1 compressed Codex session needs Node\.js 22\.15\+ or 23\.8\+/);
    expect(old.sessions[0]).toMatchObject({ totalTokens: 2200, estimatedCostUsd: undefined });
    expect((await scan()).sessions[0]!.estimatedCostUsd).toBeGreaterThan(0);
  });

  it("offers uncached files to helpers, then reuses what they cached", async () => {
    fs.writeFileSync(file(`${rollout(1)}.zst`), zlib.zstdCompressSync(transcript(uuid(1))));
    fs.writeFileSync(file(rollout(2)), transcript(uuid(2)));
    const helper = vi.fn(cacheCodexSessions);
    const run = () => scanAllUsageSources({ partition: "codex", codexHome, pricing: defaultPricing }, helper);
    expect((await run()).sessions).toHaveLength(2);
    expect(helper).toHaveBeenCalledTimes(1);
    expect(helper.mock.calls[0]![0]).toHaveLength(2);
    await run();
    expect(helper).toHaveBeenCalledTimes(1);
  });

  it("never repeats transcript text in an error, a warning or the cache", () => {
    fs.writeFileSync(file(rollout(1)), `${transcript(uuid(1))}SENTINEL-secret not json\n{"text": SENTINEL-secret}\n`);
    fs.writeFileSync(path.join(codexHome, "external_agent_session_imports.json"), "SENTINEL-secret");
    writeState([{ id: uuid(1), rollout: file(rollout(1)) }]);
    const result = scanCodex({ codexHome, pricing: defaultPricing });
    expect(result.sessions[0]!.parseErrors).toEqual(["jsonl_line_8:invalid_json", "jsonl_line_9:invalid_json"]);
    expect(JSON.stringify(result)).not.toContain("SENTINEL");
    const cache = path.join(home, "repospend", "cache");
    const cached = fs.readdirSync(cache, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".json"));
    expect(cached).toHaveLength(1);
    expect(fs.readFileSync(path.join(cache, cached[0]!), "utf8")).not.toContain("SENTINEL");
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("keeps the sessions next to an unreadable folder and names it once", () => {
    for (const [n, day] of [[1, "14"], [2, "15"], [3, "16"]] as const) {
      fs.mkdirSync(file(day));
      fs.writeFileSync(path.join(file(day), rollout(n)), transcript(uuid(n)));
    }
    fs.chmodSync(file("15"), 0);
    try {
      const result = scanCodex({ codexHome, pricing: defaultPricing });
      expect(result.sessions.map((session) => session.id).sort()).toEqual([uuid(1), uuid(3)]);
      expect(result.source.warnings.filter((warning) => warning.startsWith("Unable to read Codex sessions"))).toEqual([expect.stringContaining(file("15"))]);
    } finally {
      fs.chmodSync(file("15"), 0o700);
    }
  });

  it("still reads a transcript stored as one indented JSON document", () => {
    const records = transcript(uuid(1)).trim().split("\n").map((line) => JSON.parse(line) as unknown);
    fs.writeFileSync(file("session.json"), JSON.stringify(records, null, 2));
    expect(scanCodex({ codexHome, pricing: defaultPricing }).sessions[0]).toMatchObject({ id: uuid(1), totalTokens: 2200, parseStatus: "ok", rawEventCount: 7 });
  });
});
