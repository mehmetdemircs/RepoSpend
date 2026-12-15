import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync as Database } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normalizeAntigravityModel, scanAntigravity } from "./antigravity.js";

const tempDirs: string[] = [];
let previousRepoSpendHome: string | undefined;
const pricing = {
  "gemini-4-neon": { inputPerMillion: 3, cachedInputPerMillion: 0.15, outputPerMillion: 15, reasoningOutputPerMillion: 15 },
  "claude-opus-5-5": { inputPerMillion: 4, cachedInputPerMillion: 0.2, cacheCreationInputPerMillion: 5, outputPerMillion: 20 },
};

beforeEach(() => {
  previousRepoSpendHome = process.env.REPOSPEND_HOME;
  process.env.REPOSPEND_HOME = makeTempDir();
});

afterEach(() => {
  if (previousRepoSpendHome === undefined) delete process.env.REPOSPEND_HOME;
  else process.env.REPOSPEND_HOME = previousRepoSpendHome;
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

// Minimal protobuf encoder for fixtures (field -> varint | bytes | string | nested message).
type Value = number | string | Buffer | Array<[number, Value]>;
function varint(value: number): Buffer {
  const bytes: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    bytes.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  bytes.push(rest);
  return Buffer.from(bytes);
}
function encode(fields: Array<[number, Value]>): Buffer {
  return Buffer.concat(fields.map(([number, value]) => {
    if (typeof value === "number") return Buffer.concat([varint(number * 8), varint(value)]);
    const bytes = Array.isArray(value) ? encode(value) : Buffer.isBuffer(value) ? value : Buffer.from(value);
    return Buffer.concat([varint(number * 8 + 2), varint(bytes.length), bytes]);
  }));
}
const usage = (fields: { modelId?: number; input: number; output: number; cacheWrite?: number; cacheRead?: number; reasoning?: number; visible?: number; responseId?: string }): Array<[number, Value]> => [
  ...(fields.modelId ? [[1, fields.modelId] as [number, Value]] : []),
  [2, fields.input],
  [3, fields.output],
  ...(fields.cacheWrite ? [[4, fields.cacheWrite] as [number, Value]] : []),
  ...(fields.cacheRead ? [[5, fields.cacheRead] as [number, Value]] : []),
  ...(fields.reasoning !== undefined ? [[9, fields.reasoning] as [number, Value]] : []),
  ...(fields.visible !== undefined ? [[10, fields.visible] as [number, Value]] : []),
  ...(fields.responseId ? [[11, fields.responseId] as [number, Value]] : []),
];
const timestamp = (iso: string): Array<[number, Value]> => [[1, Math.floor(Date.parse(iso) / 1000)]];

function createConversation(root: string, id: string, build: (db: Database) => void): string {
  const dir = path.join(root, "conversations");
  fs.mkdirSync(dir, { recursive: true });
  const dbPath = path.join(dir, `${id}.db`);
  const db = new Database(dbPath);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("CREATE TABLE steps (idx integer PRIMARY KEY, step_type integer, metadata blob); CREATE TABLE gen_metadata (idx integer PRIMARY KEY, data blob, size integer); CREATE TABLE trajectory_metadata_blob (id text PRIMARY KEY, data blob);");
  build(db);
  db.close();
  return dbPath;
}

function createSummaries(root: string, rows: Array<{ id: string; title: string; workspace?: string }>): void {
  fs.mkdirSync(root, { recursive: true });
  const db = new Database(path.join(root, "conversation_summaries.db"));
  db.exec("CREATE TABLE conversation_summaries (conversation_id text PRIMARY KEY, title text, workspace_uris text NOT NULL, last_modified_time datetime NOT NULL)");
  for (const row of rows) db.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?)").run(row.id, row.title, JSON.stringify(row.workspace ? [pathToFileURL(row.workspace).href] : []), "2026-12-05 15:45:11.5+00:00");
  db.close();
}

describe("Antigravity adapter", () => {
  it("keeps explicit step effort for matching generations and standalone steps", () => {
    const root = makeTempDir();
    createConversation(root, "effort", (db) => {
      for (const idx of [1, 2]) {
        const tokens = usage({ input: 50, output: 5, responseId: "effort-" + idx });
        db.prepare("INSERT INTO steps VALUES (?, ?, ?)").run(idx, 15, encode([[9, tokens], [24, [[12, "gemini-4-neon"], [8, "Gemini 4 Neon (High)"]]]]));
        if (idx === 1) db.prepare("INSERT INTO gen_metadata VALUES (?, ?, 0)").run(0, encode([[1, [[4, tokens], [19, "gemini-4-neon"]]], [2, 1]]));
      }
    });
    const result = scanAntigravity({ antigravityHome: root, pricing });
    expect(result.sessions[0]?.pricingRequests?.map(request => request.effort)).toEqual(["high", "high"]);
  });

  it("decodes generator usage, dates it from steps, and maps the workspace", () => {
    const root = makeTempDir();
    const workspace = path.join(makeTempDir(), "antigravity-repo");
    fs.mkdirSync(workspace);
    createSummaries(root, [{ id: "conv-1", title: "Refactor", workspace }]);
    createConversation(root, "conv-1", (db) => {
      const primary = usage({ modelId: 1532, input: 7_192, output: 16_576, cacheRead: 15_490, reasoning: 10_152, visible: 6_424, responseId: "resp-1" });
      db.prepare("INSERT INTO steps VALUES (?, ?, ?)").run(1, 15, encode([[8, timestamp("2026-12-05T15:45:11Z")], [9, primary], [24, [[1, 1532], [12, "gemini-4-neon"]]]]));
      db.prepare("INSERT INTO steps VALUES (?, ?, ?)").run(2, 1, encode([[8, timestamp("2026-12-05T15:46:00Z")]]));
      // Retry field 17 mirrors the primary usage and must not double count.
      db.prepare("INSERT INTO gen_metadata VALUES (?, ?, 0)").run(0, encode([[1, [[3, 1532], [4, primary], [17, [[2, primary]]], [19, "gemini-4-neon"], [21, "Gemini 4 Neon (High)"]]], [2, Buffer.from([1])]]));
      // An id-less generation for step 2 that only carries a numeric model id.
      db.prepare("INSERT INTO gen_metadata VALUES (?, ?, 0)").run(1, encode([[1, [[3, 1532], [4, usage({ modelId: 1532, input: 100, output: 50, reasoning: 20 })]]], [2, Buffer.from([2])]]));
      db.prepare("INSERT INTO gen_metadata VALUES (?, ?, 0)").run(2, encode([[1, [[4, usage({ input: 0, output: 0 })]]]]));
      db.prepare("INSERT INTO gen_metadata VALUES (?, ?, 0)").run(3, Buffer.from([0xff, 0xff]));
    });
    const result = scanAntigravity({ antigravityHome: root, pricing });
    expect(result.sessions).toHaveLength(1);
    const session = result.sessions[0]!;
    expect(session).toMatchObject({ id: "antigravity:conv-1", sourceClient: "antigravity", cwd: workspace, title: "Refactor", model: "gemini-4-neon", provider: "google" });
    expect(session.pricingRequests).toHaveLength(2);
    expect(session.pricingRequests?.[0]?.effort).toBe("high");
    expect(session.pricingRequests?.map((request) => request.timestamp)).toEqual(["2026-12-05T15:45:11.000Z", "2026-12-05T15:46:00.000Z"]);
    // Cache reads are reported apart from input and become a subset of normalized input.
    expect(session.inputTokens).toBe(7_192 + 15_490 + 100);
    expect(session.cachedInputTokens).toBe(15_490);
    expect(session.outputTokens).toBe(6_424 + 30);
    expect(session.reasoningTokens).toBe(10_152 + 20);
    expect(session.estimatedCostUsd).toBe(0.27359);
    expect(session.warnings).toContain("antigravity_malformed_rows_skipped");
    expect(result.stats.malformedFileCount).toBe(1);
  });

  it("dedupes responses echoed across conversations, keeps model slices, and leaves sources untouched", () => {
    const root = makeTempDir();
    const shared = usage({ input: 1_000, output: 10, cacheWrite: 200, responseId: "shared" });
    createConversation(root, "a-parent", (db) => {
      db.prepare("INSERT INTO gen_metadata VALUES (?, ?, 0)").run(0, encode([[1, [[4, shared], [19, "claude-opus-5-5-high"]]]]));
      db.prepare("INSERT INTO gen_metadata VALUES (?, ?, 0)").run(1, encode([[1, [[4, usage({ input: 10, output: 1, responseId: "neon" })], [21, "Gemini 4 Neon (High)"]]]]));
    });
    createConversation(root, "b-child", (db) => {
      db.prepare("INSERT INTO steps VALUES (?, ?, ?)").run(1, 1, encode([[8, timestamp("2026-12-05T10:00:00Z")]]));
      db.prepare("INSERT INTO gen_metadata VALUES (?, ?, 0)").run(0, encode([[1, [[4, shared], [19, "claude-opus-5-5-high"]]]]));
    });
    const before = fs.readdirSync(path.join(root, "conversations")).sort();
    const result = scanAntigravity({ antigravityHome: root, pricing });
    expect(fs.readdirSync(path.join(root, "conversations")).sort()).toEqual(before);
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]?.modelUsage?.map((slice) => slice.model)).toEqual(["claude-opus-5-5", "gemini-4-neon"]);
    expect(result.sessions[0]?.cacheCreationInputTokens).toBe(200);
    expect(result.sessions[0]?.warnings).toEqual(expect.arrayContaining(["antigravity_request_time_from_conversation", "antigravity_missing_cwd"]));
  });

  it("keeps step usage when the linked generation has no usable usage, and distinct retry ids", () => {
    const root = makeTempDir();
    createConversation(root, "conv-steps", (db) => {
      const step = (idx: number, tokens: Array<[number, Value]>) => db.prepare("INSERT INTO steps VALUES (?, ?, ?)").run(idx, 15, encode([[8, timestamp("2026-12-05T10:00:00Z")], [9, tokens], [24, [[12, "gemini-4-neon"]]]]));
      step(1, usage({ input: 100, output: 10 }));
      step(2, usage({ input: 200, output: 20, responseId: "shared-step" }));
      // Generation without a usage blob, and one with all-zero usage, must not erase their steps.
      db.prepare("INSERT INTO gen_metadata VALUES (?, ?, 0)").run(0, encode([[1, [[19, "gemini-4-neon"]]], [2, Buffer.from([1])]]));
      db.prepare("INSERT INTO gen_metadata VALUES (?, ?, 0)").run(1, encode([[1, [[4, usage({ input: 0, output: 0, responseId: "shared-step" })], [19, "gemini-4-neon"]]], [2, Buffer.from([2])]]));
      // Same token counts under different explicit response ids are two billed calls.
      const call = (id: string) => usage({ input: 50, output: 5, responseId: id });
      db.prepare("INSERT INTO gen_metadata VALUES (?, ?, 0)").run(2, encode([[1, [[4, call("first")], [17, [[2, call("second")]]], [19, "gemini-4-neon"]]]]));
    });
    const session = scanAntigravity({ antigravityHome: root, pricing }).sessions[0]!;
    expect(session.pricingRequests?.map((request) => request.inputTokens).sort((a, b) => a - b)).toEqual([50, 50, 100, 200]);
  });

  it("leaves undated requests undated and keeps conversations without token data", () => {
    const root = makeTempDir();
    createSummaries(root, [{ id: "undated", title: "Undated" }, { id: "no-usage", title: "No usage" }]);
    createConversation(root, "undated", (db) => {
      db.prepare("INSERT INTO gen_metadata VALUES (?, ?, 0)").run(0, encode([[1, [[4, usage({ input: 10, output: 1, responseId: "u" })], [19, "gemini-4-argon"]]]]));
    });
    createConversation(root, "no-usage", (db) => {
      db.prepare("INSERT INTO steps VALUES (?, ?, ?)").run(1, 1, encode([[8, timestamp("2026-12-06T10:00:00Z")]]));
    });
    const sessions = scanAntigravity({ antigravityHome: root, pricing }).sessions;
    const undated = sessions.find((session) => session.id === "antigravity:undated")!;
    expect(undated.pricingRequests?.[0]?.timestamp).toBeUndefined();
    expect(undated.startedAt).toBe("2026-12-05T15:45:11.500Z");
    expect(undated.warnings).toContain("request_timestamp_missing");
    const noUsage = sessions.find((session) => session.id === "antigravity:no-usage")!;
    expect(noUsage).toMatchObject({ estimatedCostUsd: undefined, pricingRequests: undefined, title: "No usage" });
    expect(noUsage.warnings).toContain("missing_token_breakdown");
  });

  it("includes active conversations whose new requests are only in the WAL", () => {
    const root = makeTempDir();
    const dbPath = createConversation(root, "active", () => undefined);
    const writer = new Database(dbPath);
    writer.exec("PRAGMA wal_autocheckpoint = 0");
    writer.prepare("INSERT INTO steps VALUES (?, ?, ?)").run(1, 15, encode([[8, timestamp("2026-12-12T00:05:00Z")], [9, usage({ input: 30, output: 3, responseId: "wal" })], [24, [[12, "gemini-4-neon"]]]]));
    const old = new Date("2026-12-11T23:00:00Z");
    fs.utimesSync(dbPath, old, old);
    try {
      expect(fs.statSync(`${dbPath}-wal`).size).toBeGreaterThan(0);
      const result = scanAntigravity({ antigravityHome: root, pricing, scanWindow: { fromMs: Date.parse("2026-12-12T00:00:00Z") } });
      expect(result.sessions.map((session) => session.pricingRequests?.[0]?.timestamp)).toEqual(["2026-12-12T00:05:00.000Z"]);
    } finally {
      writer.close();
    }
  });

  it("warns on missing roots, corrupt files, and unsupported schemas", () => {
    expect(scanAntigravity({ antigravityHome: path.join(makeTempDir(), "missing"), pricing }).source.warnings[0]).toContain("not found");
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, "conversations"));
    fs.writeFileSync(path.join(root, "conversations", "bad.db"), "not sqlite");
    const odd = new Database(path.join(root, "conversations", "odd.db"));
    odd.exec("CREATE TABLE steps (idx integer)");
    odd.close();
    const result = scanAntigravity({ antigravityHome: root, pricing });
    expect(result.sessions).toEqual([]);
    expect(result.stats.parseFailureCount).toBe(2);
  });

  it("normalizes routing ids and display names to price cards", () => {
    expect(["gemini-4-neon-r", "gemini-4-argon-trial", "Gemini 4 Argon (Medium)", "gemini-3.8-flash-n", "claude-opus-5-5-medium", "Claude Opus 5.5 (High)", "claude-sonnet-5-5"].map(normalizeAntigravityModel))
      .toEqual(["gemini-4-neon", "gemini-4-argon", "gemini-4-argon", "gemini-3.8-flash", "claude-opus-5-5", "claude-opus-5-5", "claude-sonnet-5-5"]);
  });
});

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-antigravity-"));
  tempDirs.push(dir);
  return dir;
}
