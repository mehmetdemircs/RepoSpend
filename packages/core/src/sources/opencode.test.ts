import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync as Database } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scanOpenCode } from "./opencode.js";

const tempDirs: string[] = [];
let previousRepoSpendHome: string | undefined;
const pricing = { "claude-sonnet-4-5": { inputPerMillion: 3, cachedInputPerMillion: 0.3, cacheCreationInputPerMillion: 3.75, outputPerMillion: 15 } };

beforeEach(() => {
  previousRepoSpendHome = process.env.REPOSPEND_HOME;
  process.env.REPOSPEND_HOME = makeTempDir();
});

afterEach(() => {
  if (previousRepoSpendHome === undefined) delete process.env.REPOSPEND_HOME;
  else process.env.REPOSPEND_HOME = previousRepoSpendHome;
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const assistant = (model: string, tokens: Record<string, unknown>, created: number) => JSON.stringify({ time: { created }, agent: "build", model: { id: model, providerID: "anthropic" }, tokens });

function createV2Database(dbPath: string, wal = false): void {
  const db = new Database(dbPath);
  if (wal) db.exec("PRAGMA journal_mode = WAL");
  db.exec(`CREATE TABLE session_v2 (id text PRIMARY KEY, project_id text NOT NULL, parent_id text, directory text NOT NULL, title text, time_created integer NOT NULL, time_updated integer NOT NULL);
    CREATE TABLE session_message (id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, seq integer NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);`);
  db.prepare("INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?, ?)").run("ses_1", "p", null, "/work/opencode-repo", "Fix tests", 1_790_000_000_000, 1_790_000_100_000);
  const insert = db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?, ?)");
  insert.run("m_user", "ses_1", "user", 1, 1_790_000_000_000, 0, JSON.stringify({ text: "private prompt" }));
  insert.run("m_1", "ses_1", "assistant", 2, 1_790_000_001_000, 0, assistant("claude-sonnet-4-5", { input: 1_000, output: 100, reasoning: 300, cache: { read: 4_000, write: 500 } }, 1_790_000_001_000));
  insert.run("m_2", "ses_1", "compaction", 3, 1_790_000_002_000, 0, assistant("anthropic/claude-sonnet-4.5", { input: 10, output: 20, reasoning: 0, cache: { read: 0, write: 0 } }, 1_790_000_002_000));
  insert.run("m_err", "ses_1", "assistant", 4, 1_790_000_003_000, 0, JSON.stringify({ time: { created: 1_790_000_003_000 }, model: { id: "claude-sonnet-4-5" }, error: { name: "x" } }));
  insert.run("m_zero", "ses_1", "assistant", 5, 1_790_000_004_000, 0, assistant("claude-sonnet-4-5", { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, 1_790_000_004_000));
  insert.run("m_bad", "ses_1", "assistant", 6, 1_790_000_005_000, 0, "{not json");
  db.close();
}

describe("OpenCode adapter", () => {
  it("unions prompt IDs across schema migrations and databases", () => {
    const home = makeTempDir();
    createV2Database(path.join(home, "opencode.db"));
    for (const file of ["opencode.db", "opencode-legacy.db"]) {
      const db = new Database(path.join(home, file));
      db.exec("CREATE TABLE message (id text PRIMARY KEY, session_id text, data text)");
      const insert = db.prepare("INSERT INTO message VALUES (?, ?, ?)");
      for (const id of ["m_user", "m_shared", file]) insert.run(id, "ses_1", JSON.stringify({ role: "user" }));
      db.close();
      if (file === "opencode.db") expect(scanOpenCode({ opencodeHome: home, pricing }).sessions[0]?.userPromptCount).toBe(3);
    }
    expect(scanOpenCode({ opencodeHome: home, pricing }).sessions[0]?.userPromptCount).toBe(4);
  });

  it("imports session_v2 assistant and compaction usage with separate cache and reasoning buckets", () => {
    const home = makeTempDir();
    createV2Database(path.join(home, "opencode.db"));
    const result = scanOpenCode({ opencodeHome: home, pricing });
    expect(result.sessions).toHaveLength(1);
    const session = result.sessions[0]!;
    expect(session.sourceClient).toBe("opencode");
    expect(session.id).toBe("opencode:ses_1");
    expect(session.cwd).toBe("/work/opencode-repo");
    expect(session.title).toBe("Fix tests");
    expect(session.inputTokens).toBe(5_510);
    expect(session.cachedInputTokens).toBe(4_000);
    expect(session.cacheCreationInputTokens).toBe(500);
    expect(session.outputTokens).toBe(120);
    expect(session.reasoningTokens).toBe(300);
    expect(session.totalTokens).toBe(5_930);
    expect(session.userPromptCount).toBe(1);
    expect(session.pricingRequests).toHaveLength(2);
    expect(session.pricingRequests?.map((request) => request.model)).toEqual(["claude-sonnet-4-5", "claude-sonnet-4.5"]);
    expect(session.pricingRequests?.[0]).toMatchObject({ requestInputTokens: 5_500, timestamp: new Date(1_790_000_001_000).toISOString(), sourceClient: "opencode" });
    // 1000*3 + 4000*0.3 + 500*3.75 + (100+300)*15 = 0.0120750; compaction 10*3 + 20*15 = 0.00033.
    expect(session.estimatedCostUsd).toBe(0.012405);
    expect(session.provider).toBe("anthropic");
    // Only the exact, unrouted model ID carries its provider for free-model pricing.
    expect(session.pricingRequests?.map((request) => request.provider)).toEqual(["anthropic", undefined]);
    expect(result.stats.malformedFileCount).toBe(1);
    expect(result.source.warnings.some((warning) => warning.includes("malformed OpenCode message rows"))).toBe(true);
  });

  it("supports the legacy session/message schema and dedupes migrated message ids", () => {
    const home = makeTempDir();
    createV2Database(path.join(home, "opencode.db"));
    const legacy = new Database(path.join(home, "opencode-legacy.db"));
    legacy.exec("CREATE TABLE session (id text PRIMARY KEY, directory text, title text, time_created integer, time_updated integer); CREATE TABLE message (id text PRIMARY KEY, session_id text, time_created integer, data text);");
    legacy.prepare("INSERT INTO session VALUES (?, ?, ?, ?, ?)").run("ses_old", "/work/legacy", "Old", 1_780_000_000_000, 1_780_000_000_000);
    const insert = legacy.prepare("INSERT INTO message VALUES (?, ?, ?, ?)");
    insert.run("m_1", "ses_1", 1_790_000_001_000, JSON.stringify({ role: "assistant", modelID: "claude-sonnet-4-5", providerID: "anthropic", tokens: { input: 1_000, output: 100, reasoning: 300, cache: { read: 4_000, write: 500 } } }));
    insert.run("old_1", "ses_old", 1_780_000_000_000, JSON.stringify({ role: "assistant", modelID: "claude-sonnet-4-5", providerID: "anthropic", time: { created: 1_780_000_000_000 }, tokens: { input: 7, output: 3, reasoning: 0, cache: { read: 0, write: 0 } } }));
    insert.run("old_u", "ses_old", 1_780_000_000_000, JSON.stringify({ role: "user" }));
    legacy.close();
    const result = scanOpenCode({ opencodeHome: home, pricing });
    expect(result.stats.databaseFileCount).toBe(2);
    const byId = new Map(result.sessions.map((session) => [session.id, session]));
    expect(byId.get("opencode:ses_1")?.pricingRequests).toHaveLength(2);
    expect(byId.get("opencode:ses_old")).toMatchObject({ cwd: "/work/legacy", inputTokens: 7, outputTokens: 3, userPromptCount: 1, startedAt: new Date(1_780_000_000_000).toISOString() });
  });

  it("keeps sessions without token data but drops sessions that only echo counted messages", () => {
    const home = makeTempDir();
    createV2Database(path.join(home, "opencode.db"));
    const db = new Database(path.join(home, "opencode.db"));
    const session = db.prepare("INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?, ?)");
    session.run("ses_nousage", "p", null, "/work/opencode-repo", "Errored", 1_790_000_200_000, 1_790_000_300_000);
    session.run("ses_empty", "p", null, "/work/opencode-repo", "Never used", 1_790_000_200_000, 1_790_000_200_000);
    session.run("ses_echo", "p", null, "/work/opencode-repo", "Echo", 1_790_000_200_000, 1_790_000_200_000);
    const insert = db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?, ?)");
    insert.run("n_user", "ses_nousage", "user", 1, 1_790_000_200_000, 0, "{}");
    insert.run("n_err", "ses_nousage", "assistant", 2, 1_790_000_201_000, 0, JSON.stringify({ time: { created: 1_790_000_201_000 }, model: { id: "claude-sonnet-4-5" }, error: { name: "x" } }));
    db.close();
    const legacy = new Database(path.join(home, "opencode-legacy.db"));
    legacy.exec("CREATE TABLE message (id text PRIMARY KEY, session_id text, time_created integer, data text);");
    legacy.prepare("INSERT INTO message VALUES (?, ?, ?, ?)").run("m_1", "ses_echo", 1_790_000_001_000, JSON.stringify({ role: "assistant", modelID: "claude-sonnet-4-5", tokens: { input: 1_000, output: 100, reasoning: 300, cache: { read: 4_000, write: 500 } } }));
    legacy.close();
    const ids = new Map(scanOpenCode({ opencodeHome: home, pricing }).sessions.map((item) => [item.id, item]));
    expect([...ids.keys()].sort()).toEqual(["opencode:ses_1", "opencode:ses_nousage"]);
    expect(ids.get("opencode:ses_nousage")).toMatchObject({ estimatedCostUsd: undefined, userPromptCount: 1, title: "Errored", startedAt: new Date(1_790_000_200_000).toISOString() });
    expect(ids.get("opencode:ses_nousage")?.warnings).toContain("missing_token_breakdown");
  });

  it("reads WAL databases without creating sidecars or changing source files", () => {
    const home = makeTempDir();
    const dbPath = path.join(home, "opencode.db");
    const writer = new Database(dbPath);
    writer.exec("PRAGMA journal_mode = WAL");
    writer.close();
    createV2Database(dbPath, true);
    const keep = new Database(dbPath);
    keep.exec("PRAGMA wal_autocheckpoint = 0");
    keep.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?, ?)").run("m_wal", "ses_1", "assistant", 9, 1_790_000_009_000, 0, assistant("claude-sonnet-4-5", { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } }, 1_790_000_009_000));
    const before = snapshotDir(home);
    const result = scanOpenCode({ opencodeHome: home, pricing });
    const after = snapshotDir(home);
    keep.close();
    expect(before.map(([name]) => name)).toEqual(["opencode.db", "opencode.db-shm", "opencode.db-wal"]);
    expect(result.sessions[0]?.pricingRequests).toHaveLength(3);
    expect(after).toEqual(before);
  });

  it("warns instead of crashing on missing, empty, and corrupt databases", () => {
    expect(scanOpenCode({ opencodeHome: path.join(makeTempDir(), "missing"), pricing }).source.warnings[0]).toContain("not found");
    const home = makeTempDir();
    new Database(path.join(home, "opencode.db")).close();
    fs.writeFileSync(path.join(home, "opencode-corrupt.db"), "not sqlite");
    const result = scanOpenCode({ opencodeHome: home, pricing });
    expect(result.sessions).toEqual([]);
    expect(result.stats.parseFailureCount).toBe(2);
  });
});

it("prices free OpenCode provider models at $0 without hiding other providers", () => {
  const home = makeTempDir();
  const db = new Database(path.join(home, "opencode.db"));
  db.exec(`CREATE TABLE session_v2 (id text PRIMARY KEY, project_id text NOT NULL, parent_id text, directory text NOT NULL, title text, time_created integer NOT NULL, time_updated integer NOT NULL);
    CREATE TABLE session_message (id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, seq integer NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);`);
  const message = (provider: string) => JSON.stringify({ time: { created: 1_790_000_001_000 }, model: { id: "big-pickle", providerID: provider }, tokens: { input: 100, output: 10, reasoning: 5, cache: { read: 50, write: 0 } } });
  for (const [session, provider] of [["ses_free", "opencode"], ["ses_other", "openrouter"]] as const) {
    db.prepare("INSERT INTO session_v2 VALUES (?, 'p', null, '/work/r', 't', 1790000000000, 1790000100000)").run(session);
    db.prepare("INSERT INTO session_message VALUES (?, ?, 'assistant', 1, 1790000001000, 0, ?)").run(session + "_m", session, message(provider));
  }
  db.close();
  const sessions = scanOpenCode({ opencodeHome: home, pricing }).sessions;
  const byId = Object.fromEntries(sessions.map((session) => [session.id, session]));
  expect(byId["opencode:ses_free"]).toMatchObject({ estimatedCostUsd: 0, totalTokens: 165 });
  expect(byId["opencode:ses_free"]?.warnings).toContain("free_model:opencode:big-pickle");
  expect(byId["opencode:ses_other"]?.estimatedCostUsd).toBeUndefined();
  expect(byId["opencode:ses_other"]?.warnings).toContain("unknown_pricing_model:big-pickle");
});

function snapshotDir(dir: string): Array<[string, number, number]> {
  return fs.readdirSync(dir).sort().map((name) => {
    const stat = fs.statSync(path.join(dir, name));
    return [name, stat.size, stat.mtimeMs];
  });
}

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-opencode-"));
  tempDirs.push(dir);
  return dir;
}
