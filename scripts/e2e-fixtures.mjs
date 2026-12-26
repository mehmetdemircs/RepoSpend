// Seeds a disposable HOME with small, realistic local data for every automatic RepoSpend source.
// Shapes follow the 0.2.0 adapter contracts; adjust here (not in the harness) if an adapter's schema changes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync as Database } from "node:sqlite";

const DAY = 86_400_000;
const at = (daysAgo, hour = 10, minute = 0) => {
  const date = new Date(Date.now() - daysAgo * DAY);
  date.setUTCHours(hour, minute, 0, 0);
  return date;
};
const iso = (date, seconds = 0) => new Date(date.getTime() + seconds * 1000).toISOString();
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const jsonl = (rows) => rows.map((row) => (typeof row === "string" ? row : JSON.stringify(row))).join("\n") + "\n";

// Minimal protobuf writer for Antigravity gen_metadata blobs (wire types 0 and 2 only).
function varint(value) {
  const bytes = [];
  let rest = BigInt(value);
  do {
    let byte = Number(rest & 0x7fn);
    rest >>= 7n;
    if (rest) byte |= 0x80;
    bytes.push(byte);
  } while (rest);
  return Buffer.from(bytes);
}
function message(fields) {
  return Buffer.concat(fields.flatMap(([number, value]) => {
    if (typeof value === "number") return [varint(number << 3), varint(value)];
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, "utf8");
    return [varint((number << 3) | 2), varint(bytes.length), bytes];
  }));
}
assert.deepEqual([...varint(300)], [0xac, 0x02]);

// Real local repo with one dated commit (fake author, no remote, user/system git config ignored).
function gitRepo(root, name, home, committedAt) {
  const dir = path.join(root, name);
  write(path.join(dir, "README.md"), `# ${name}\n`);
  const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(home, ".e2e-gitconfig-none"), GIT_AUTHOR_NAME: "E2E Fixture", GIT_AUTHOR_EMAIL: "e2e@example.invalid", GIT_COMMITTER_NAME: "E2E Fixture", GIT_COMMITTER_EMAIL: "e2e@example.invalid", GIT_AUTHOR_DATE: iso(committedAt), GIT_COMMITTER_DATE: iso(committedAt) };
  for (const args of [["init", "-q", "-b", "main"], ["add", "README.md"], ["-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", `e2e: ${name} fixture commit`]]) {
    // Git's automatic maintenance outlives the commit and would touch the fixture while it is being compared.
    const result = spawnSync("git", ["-C", dir, "-c", "maintenance.auto=false", "-c", "gc.auto=0", ...args], { env, encoding: "utf8" });
    assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  }
  return dir;
}

function seedCodex(home, repo, longTitleRepo) {
  const started = at(2, 9);
  const id = "019e2e00-0000-7000-8000-00000000c0de";
  const rollout = path.join(home, ".codex", "sessions", ...iso(started).slice(0, 10).split("-"), `rollout-${iso(started).slice(0, 19).replaceAll(":", "-")}-${id}.jsonl`);
  const usage = (input, cached, output, reasoning) => ({ input_tokens: input, cached_input_tokens: cached, output_tokens: output, reasoning_output_tokens: reasoning, total_tokens: input + output });
  const turn = (seconds, last, total) => ({ timestamp: iso(started, seconds), type: "event_msg", payload: { type: "token_count", info: { last_token_usage: last, total_token_usage: total, model_context_window: 400_000 } } });
  write(rollout, jsonl([
    { timestamp: iso(started), type: "session_meta", payload: { id, timestamp: iso(started), cwd: repo, originator: "codex_cli_rs", cli_version: "0.177.3", source: "cli" } },
    { timestamp: iso(started, 1), type: "turn_context", payload: { cwd: repo, model: "gpt-6.3-astra" } },
    { timestamp: iso(started, 2), type: "event_msg", payload: { type: "user_message", message: "e2e fixture prompt" } },
    turn(30, usage(120_000, 80_000, 6_000, 2_000), usage(120_000, 80_000, 6_000, 2_000)),
    { timestamp: iso(started, 40), type: "turn_context", payload: { cwd: repo, model: "gpt-6.2-sol" } },
    turn(90, usage(60_000, 50_000, 3_000, 1_000), usage(180_000, 130_000, 9_000, 3_000)),
    turn(91, usage(60_000, 50_000, 3_000, 1_000), usage(180_000, 130_000, 9_000, 3_000)), // rebroadcast checkpoint
    "{not json", // malformed line must warn, not crash
  ]));
  const db = new Database(path.join(home, ".codex", "state_5.sqlite"));
  db.exec("CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT, created_at INTEGER, updated_at INTEGER, cwd TEXT, title TEXT, model_provider TEXT, model TEXT, tokens_used INTEGER, source TEXT, thread_source TEXT)");
  db.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, rollout, Math.floor(started / 1000), Math.floor(started / 1000) + 91, repo, "E2E Codex mixed models", "openai", "gpt-6.2-sol", 189_000, "cli", "user");
  // Codex keeps thread titles uncapped; this one is a pasted 5,108-character prompt.
  const longStarted = at(4, 10);
  const longId = "019e2e00-0000-7000-8000-0000000071e1";
  const longRollout = path.join(home, ".codex", "sessions", ...iso(longStarted).slice(0, 10).split("-"), `rollout-${iso(longStarted).slice(0, 19).replaceAll(":", "-")}-${longId}.jsonl`);
  write(longRollout, jsonl([
    { timestamp: iso(longStarted), type: "session_meta", payload: { id: longId, timestamp: iso(longStarted), cwd: longTitleRepo, originator: "codex_cli_rs", cli_version: "0.177.3", source: "cli" } },
    { timestamp: iso(longStarted, 1), type: "turn_context", payload: { cwd: longTitleRepo, model: "gpt-6.3-astra" } },
    { timestamp: iso(longStarted, 2), type: "event_msg", payload: { type: "user_message", message: longTitlePrompt(longTitleRepo) } },
    { timestamp: iso(longStarted, 30), type: "event_msg", payload: { type: "token_count", info: { last_token_usage: usage(30_000, 20_000, 2_000, 500), total_token_usage: usage(30_000, 20_000, 2_000, 500), model_context_window: 400_000 } } },
  ]));
  db.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(longId, longRollout, Math.floor(longStarted / 1000), Math.floor(longStarted / 1000) + 30, longTitleRepo, longTitlePrompt(longTitleRepo), "openai", "gpt-6.3-astra", 32_000, "cli", "user");
  db.close();
  write(path.join(home, ".codex", "config.toml"), 'model = "gpt-6.3-astra"\n');
}

function seedClaude(home, repo) {
  const started = at(1, 14);
  const sessionId = "e2e-claude-0001";
  const base = { sessionId, cwd: repo, gitBranch: "main", version: "2.4.0", userType: "external" };
  const assistant = (seconds, id, usage, extra = {}) => ({ ...base, type: "assistant", uuid: `uuid-${id}`, requestId: `req-${id}`, timestamp: seconds === undefined ? undefined : iso(started, seconds), message: { id: `msg-${id}`, role: "assistant", model: "claude-sonnet-5-5", content: [{ type: "text", text: "ok" }], usage }, ...extra });
  const rows = [
    { ...base, type: "user", uuid: "uuid-u1", timestamp: iso(started), message: { role: "user", content: "e2e fixture prompt" } },
    assistant(5, "a1", { input_tokens: 2_000, cache_read_input_tokens: 40_000, cache_creation_input_tokens: 10_000, cache_creation: { ephemeral_5m_input_tokens: 6_000, ephemeral_1h_input_tokens: 4_000 }, output_tokens: 1_500 }),
    assistant(5, "a1", { input_tokens: 2_000, cache_read_input_tokens: 40_000, cache_creation_input_tokens: 10_000, cache_creation: { ephemeral_5m_input_tokens: 6_000, ephemeral_1h_input_tokens: 4_000 }, output_tokens: 1_500 }), // streamed duplicate
    assistant(60, "a2", { input_tokens: 500, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 3_000, output_tokens: 800 }), // write TTL not split
    assistant(undefined, "a3", { input_tokens: 300, cache_read_input_tokens: 1_000, output_tokens: 200 }), // untimed event must be kept
  ].map((row) => JSON.parse(JSON.stringify(row)));
  write(path.join(home, ".claude", "projects", repo.replace(/[^a-zA-Z0-9]/g, "-"), `${sessionId}.jsonl`), jsonl(rows));
}

// A real-world shaped first prompt: agent context wrapper, markdown, pasted log and an unbroken URL.
export const longTitleLength = 5108;
export function longTitlePrompt(repo) {
  const head = [
    `<environment_context>\n  <cwd>${repo}</cwd>\n  <shell>zsh</shell>\n</environment_context>`,
    "# Checkout regression: totals drift after coupon and currency switch",
    "",
    "Please investigate why `cart/totals.ts` reports a different **grand total** than the receipt when a coupon is applied before switching currency.",
    "- Reproduce with the saved basket fixture",
    "- Compare rounding in the tax and discount steps",
    "Logs from the failing run:",
    "```",
  ].join("\n");
  const log = Array.from({ length: 60 }, (_, i) => `[checkout] step=${i} subtotal=${(19.99 * (i + 1)).toFixed(2)} coupon=SPRING currency=EUR delta=0.0${i % 10}`).join("\n");
  const url = "https://example.invalid/receipts/" + "a1b2c3d4e5".repeat(30);
  const text = `${head}\n${log}\n\`\`\`\nReceipt: ${url}\n`;
  return (text + "Thanks! ".repeat(Math.ceil(longTitleLength / 8))).slice(0, longTitleLength);
}

function seedClaudeLongTitle(home, repo) {
  const started = at(3, 11);
  const sessionId = "e2e-claude-long-title";
  const base = { sessionId, cwd: repo, gitBranch: "main", version: "2.4.0", userType: "external" };
  write(path.join(home, ".claude", "projects", repo.replace(/[^a-zA-Z0-9]/g, "-"), `${sessionId}.jsonl`), jsonl([
    { ...base, type: "user", uuid: "uuid-long-u1", timestamp: iso(started), message: { role: "user", content: longTitlePrompt(repo) } },
    { ...base, type: "assistant", uuid: "uuid-long-a1", requestId: "req-long-a1", timestamp: iso(started, 20), message: { id: "msg-long-a1", role: "assistant", model: "claude-sonnet-5-5", content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1_200, cache_read_input_tokens: 8_000, output_tokens: 600 } } },
  ]));
}

// Resumed the next day: Claude splits it into two rows with the same title whose ids both end in the model name.
function seedClaudeResumed(home, repo) {
  const started = at(4, 9);
  const sessionId = "e2e-claude-resumed";
  const base = { sessionId, cwd: repo, gitBranch: "main", version: "2.4.0", userType: "external" };
  const assistant = (seconds, id, usage) => ({ ...base, type: "assistant", uuid: `uuid-${id}`, requestId: `req-${id}`, timestamp: iso(started, seconds), message: { id: `msg-${id}`, role: "assistant", model: "claude-sonnet-5-5", content: [{ type: "text", text: "ok" }], usage } });
  write(path.join(home, ".claude", "projects", repo.replace(/[^a-zA-Z0-9]/g, "-"), `${sessionId}.jsonl`), jsonl([
    { ...base, type: "user", uuid: "uuid-resumed-u1", timestamp: iso(started), aiTitle: "Refactor billing export pipeline", message: { role: "user", content: "Refactor the billing export pipeline" } },
    assistant(30, "resumed-a1", { input_tokens: 1_000, cache_read_input_tokens: 7_000, output_tokens: 500 }),
    assistant(86_400, "resumed-a2", { input_tokens: 900, cache_read_input_tokens: 6_000, output_tokens: 400 }),
  ]));
}

function seedCopilot(home) {
  const started = at(3, 16);
  const span = (index, model, input, cached, output, reasoning) => ({
    type: "span", traceId: `e2e-trace-${index}`, spanId: `e2e-span-${index}`, name: `chat ${model}`,
    startTime: [Math.floor(started / 1000) + index * 30, 0], endTime: [Math.floor(started / 1000) + index * 30 + 5, 0],
    attributes: { "gen_ai.operation.name": "chat", "gen_ai.conversation.id": "e2e-copilot-0001", "gen_ai.response.model": model, "gen_ai.usage.input_tokens": input, "gen_ai.usage.cache_read.input_tokens": cached, "gen_ai.usage.output_tokens": output, "gen_ai.usage.reasoning.output_tokens": reasoning },
  });
  // Mixed models in one conversation; OTel output is inclusive of reasoning.
  const previousWeek = { ...span(2, "gpt-6.2-astra", 40_000, 20_000, 3_000, 1_000), startTime: [Math.floor(at(10, 12) / 1000), 0], endTime: [Math.floor(at(10, 12) / 1000) + 5, 0] };
  previousWeek.attributes = { ...previousWeek.attributes, "gen_ai.conversation.id": "e2e-copilot-0002" };
  write(path.join(home, ".copilot", "otel", "e2e.jsonl"), jsonl([span(0, "gpt-6.2-astra", 30_000, 10_000, 2_000, 800), span(1, "claude-haiku-5-5", 8_000, 0, 500, 0), previousWeek]));
}

function seedGeminiCli(home, repo) {
  const slug = path.basename(repo);
  const dir = path.join(home, ".gemini", "tmp", slug);
  write(path.join(home, ".gemini", "projects.json"), JSON.stringify({ projects: { [repo]: slug } }, null, 2));
  write(path.join(dir, ".project_root"), repo);
  const started = at(1, 11);
  const reply = (id, seconds, tokens) => ({ id, timestamp: iso(started, seconds), type: "gemini", content: "ok", model: "gemini-4-neon", tokens });
  write(path.join(dir, "chats", `session-${iso(started).slice(0, 16).replace(":", "-")}-e2e00001.json`), JSON.stringify({
    sessionId: "e2e-gemini-json", projectHash: crypto.createHash("sha256").update(repo).digest("hex"), startTime: iso(started), lastUpdated: iso(started, 120),
    messages: [
      { id: "g-u1", timestamp: iso(started), type: "user", content: "e2e fixture prompt" },
      reply("g-a1", 20, { input: 12_000, output: 900, cached: 4_000, thoughts: 300, tool: 0, total: 13_200 }),
      reply("g-a2", 120, { input: 15_000, output: 400, cached: 11_000, thoughts: 100, tool: 0, total: 15_500 }),
    ],
  }, null, 2));
  const later = at(1, 18);
  write(path.join(dir, "chats", `session-${iso(later).slice(0, 16).replace(":", "-")}-e2e00002.jsonl`), jsonl([
    { sessionId: "e2e-gemini-jsonl", projectHash: "e2e", startTime: iso(later), lastUpdated: iso(later, 60), kind: "main" },
    { id: "j-u1", timestamp: iso(later), type: "user", content: "e2e fixture prompt" },
    { id: "j-a1", timestamp: iso(later, 30), type: "gemini", content: "ok", model: "gemini-4-hydrogen", tokens: { input: 5_000, output: 250, cached: 0, thoughts: 50, tool: 0, total: 5_300 } },
  ]));
  // Fixed pre-December date: Gemini 4 Argon introductory rates ($2/$0.10/$10) applied through 2026-11-30.
  write(path.join(dir, "chats", "session-2026-11-20T10-00-e2e00003.json"), JSON.stringify({
    sessionId: "e2e-gemini-historical", projectHash: "e2e", startTime: "2026-11-20T10:00:00.000Z", lastUpdated: "2026-11-20T10:01:00.000Z",
    messages: [{ id: "h-a1", timestamp: "2026-11-20T10:00:30.000Z", type: "gemini", content: "ok", model: "gemini-4-argon", tokens: { input: 100_000, output: 4_000, cached: 0, thoughts: 0, tool: 0, total: 104_000 } }],
  }));
  write(path.join(dir, "chats", "session-broken.json"), "{"); // malformed file must warn, not crash
}

function seedOpenCode(home, repo) {
  const file = path.join(home, ".local", "share", "opencode", "opencode.db");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const started = at(4, 13);
  const ms = (seconds) => started.getTime() + seconds * 1000;
  const db = new Database(file);
  db.exec("PRAGMA journal_mode = WAL"); // matches real installs; RepoSpend must not create -wal/-shm sidecars
  db.exec(`
    CREATE TABLE project (id text PRIMARY KEY, worktree text NOT NULL, vcs text, name text, time_created integer, time_updated integer);
    CREATE TABLE session_v2 (id text PRIMARY KEY, project_id text NOT NULL, workspace_id text, parent_id text, fork_session_id text, fork_boundary text, slug text NOT NULL, directory text NOT NULL, path text, title text, version text NOT NULL, share_url text, summary_additions integer, summary_deletions integer, summary_files integer, summary_diffs text, metadata text, cost real DEFAULT 0 NOT NULL, tokens_input integer DEFAULT 0 NOT NULL, tokens_output integer DEFAULT 0 NOT NULL, tokens_reasoning integer DEFAULT 0 NOT NULL, tokens_cache_read integer DEFAULT 0 NOT NULL, tokens_cache_write integer DEFAULT 0 NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL);
    CREATE TABLE session_message (id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, seq integer NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);
  `);
  db.prepare("INSERT INTO project VALUES (?, ?, 'git', ?, ?, ?)").run("e2e-proj", repo, path.basename(repo), ms(0), ms(0));
  db.prepare("INSERT INTO session_v2 (id, project_id, slug, directory, title, version, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, time_created, time_updated) VALUES (?, 'e2e-proj', 'e2e', ?, 'E2E OpenCode', '1.20.0', 0, 0, 0, 0, 0, 0, ?, ?)").run("ses_e2e_opencode", repo, ms(0), ms(300));
  const row = db.prepare("INSERT INTO session_message VALUES (?, 'ses_e2e_opencode', ?, ?, ?, ?, ?)");
  const assistant = (model, providerID, tokens, seconds) => JSON.stringify({ role: "assistant", model: { id: model, providerID }, tokens, cost: 0, time: { created: ms(seconds), completed: ms(seconds + 4) } });
  row.run("msg_e2e_1", "user", 1, ms(0), ms(0), JSON.stringify({ role: "user", content: [{ type: "text", text: "e2e fixture prompt" }] }));
  row.run("msg_e2e_2", "assistant", 2, ms(10), ms(14), assistant("claude-sonnet-5-5", "anthropic", { input: 4_000, output: 700, reasoning: 0, cache: { read: 20_000, write: 2_000 } }, 10));
  row.run("msg_e2e_3", "assistant", 3, ms(60), ms(64), assistant("gpt-6.2-sol", "openai", { input: 9_000, output: 1_100, reasoning: 400, cache: { read: 6_000, write: 0 } }, 60));
  row.run("msg_e2e_4", "compaction", 4, ms(120), ms(124), assistant("claude-sonnet-5-5", "anthropic", { input: 30_000, output: 1_500, reasoning: 0, cache: { read: 0, write: 0 } }, 120));
  row.run("msg_e2e_5", "idle", 5, ms(130), ms(130), "{}");
  row.run("msg_e2e_6", "assistant", 6, ms(140), ms(140), "not json"); // malformed row must warn, not crash
  db.close();
}

function seedAntigravity(home, repo) {
  const root = path.join(home, ".gemini", "antigravity-cli");
  const conversationId = "0e2e0000-0000-4000-8000-00000000a9a9";
  const started = at(2, 15);
  fs.mkdirSync(path.join(root, "conversations"), { recursive: true });
  const summaries = new Database(path.join(root, "conversation_summaries.db"));
  summaries.exec("CREATE TABLE `conversation_summaries` (`conversation_id` text, `title` text NOT NULL DEFAULT '', `preview` text NOT NULL DEFAULT '', `step_count` integer NOT NULL DEFAULT 0, `last_modified_time` datetime NOT NULL, `workspace_uris` text NOT NULL, `status` text NOT NULL DEFAULT '', `source` text NOT NULL DEFAULT '', `project_id` text NOT NULL DEFAULT '', PRIMARY KEY (`conversation_id`))");
  summaries.prepare("INSERT INTO conversation_summaries (conversation_id, title, step_count, last_modified_time, workspace_uris) VALUES (?, ?, 2, ?, ?)").run(conversationId, "E2E Antigravity", iso(started, 90), JSON.stringify([`file://${repo}`]));
  summaries.close();

  const generation = (seconds, model, usage) => message([[1, message([
    [3, 1],
    [4, message([[2, usage.input], [3, usage.output + usage.reasoning], [4, usage.write], [5, usage.read], [9, usage.reasoning], [10, usage.output], [11, `resp-${seconds}`]])],
    [9, message([[4, message([[1, Math.floor(started / 1000) + seconds], [2, 0]])]])],
    [19, model],
  ])]]);
  const db = new Database(path.join(root, "conversations", `${conversationId}.db`));
  db.exec("CREATE TABLE `gen_metadata` (`idx` integer, `data` blob, `size` integer NOT NULL DEFAULT 0, PRIMARY KEY (`idx`)); CREATE TABLE `steps` (`idx` integer, `step_type` integer NOT NULL DEFAULT 0, `metadata` blob, PRIMARY KEY (`idx`)); CREATE TABLE `trajectory_metadata_blob` (`id` text DEFAULT 'main', `data` blob, PRIMARY KEY (`id`));");
  const insert = db.prepare("INSERT INTO gen_metadata (idx, data, size) VALUES (?, ?, ?)");
  for (const [idx, blob] of [
    [0, generation(10, "gemini-4-neon", { input: 18_000, output: 1_200, reasoning: 600, read: 9_000, write: 0 })],
    [1, generation(80, "gemini-4-neon", { input: 22_000, output: 800, reasoning: 200, read: 17_000, write: 0 })],
  ]) insert.run(idx, blob, blob.length);
  insert.run(2, Buffer.from([0xff, 0xff]), 2); // undecodable blob must warn, not crash
  db.close();
}

/** Seeds every automatic source under `home`. Returns repo paths and the expectations the harness asserts. */
export function seedFixtures(home) {
  const work = path.join(home, "work");
  // alpha's commit follows the Claude session by 2h (matched) and the Codex session by 31h (unmatched, >24h window).
  const alpha = gitRepo(work, "e2e-alpha", home, at(1, 16));
  const beta = gitRepo(work, "e2e-beta", home, at(1, 20));
  seedCodex(home, alpha, beta);
  seedClaude(home, alpha);
  seedClaudeLongTitle(home, beta);
  seedClaudeResumed(home, alpha);
  seedCopilot(home);
  seedGeminiCli(home, beta);
  seedOpenCode(home, beta);
  seedAntigravity(home, beta);
  return {
    repos: { alpha, beta },
    // Minimum imported sessions per source id. Cursor is opt-in and intentionally absent.
    sessions: { codex: 2, claude: 4, copilot: 2, "gemini-cli": 3, opencode: 1, antigravity: 1 },
    repoNames: ["e2e-alpha", "e2e-beta"],
    commitSubject: "e2e: e2e-alpha fixture commit",
    longTitle: longTitlePrompt(beta),
    // Source data roots that RepoSpend must never modify (no edits, no new sidecar files).
    readOnlyRoots: [".codex", ".claude", ".copilot", ".gemini", ".local/share/opencode", "work"].map((item) => path.join(home, item)),
  };
}
