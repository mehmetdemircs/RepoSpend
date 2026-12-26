import { execFile, spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { promisify } from "node:util";
import { StringDecoder } from "node:string_decoder";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { capacitySources } from "./data.js";
import type { CapacityReport, CapacityWindow } from "@repospend/types";

function percent(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
}
// Label windows by duration, never by primary/secondary position, so a weekly-only plan gets no short window.
function codexWindow(used: unknown, mins: unknown, resetsAt: unknown, observed: number): CapacityWindow[] {
  if (!percent(used) || !(typeof mins === "number" && mins > 0)) return [];
  return [
    {
      provider: "Codex",
      pool: "Account",
      window: mins === 10080 ? "Weekly" : mins % 60 ? mins + " min" : mins / 60 + " hours",
      remaining: 100 - used,
      observed,
      reset: typeof resetsAt === "number" && Number.isFinite(resetsAt) ? resetsAt * 1000 : null,
    },
  ];
}
export function codexWindows(line: string): CapacityWindow[] {
  if (!line.includes('"rate_limits"')) return [];
  try {
    const { timestamp, payload } = JSON.parse(line);
    const observed = Date.parse(timestamp);
    const limits = payload?.rate_limits;
    if (!Number.isFinite(observed) || !limits || (limits.limit_id && limits.limit_id !== "codex")) return [];
    return [limits.primary, limits.secondary].flatMap((w) => codexWindow(w?.used_percent, w?.window_minutes, w?.resets_at, observed));
  } catch {
    return [];
  }
}
// Maps an app-server `account/rateLimits/read` result.
export function codexLiveWindows(result: unknown, observed: number): CapacityWindow[] {
  const r = result as { rateLimits?: any; rateLimitsByLimitId?: Record<string, any> } | null;
  const limits = r?.rateLimitsByLimitId?.codex ?? r?.rateLimits;
  if (!limits || (limits.limitId && limits.limitId !== "codex")) return [];
  return [limits.primary, limits.secondary].flatMap((w) => codexWindow(w?.usedPercent, w?.windowDurationMins, w?.resetsAt, observed));
}

type CodexFailure = NonNullable<CapacityReport["codexFailure"]>;
type CodexResult = { rows: CapacityWindow[]; failure?: CodexFailure };
type Start = (command: string, args: string[], options: SpawnOptions) => ChildProcess;
// Asks the signed-in Codex app server for account limits only: no thread, no model request, no credential reads.
export function codexUsage(start: Start = spawn, timeout = 12000, grace = 1000): Promise<CodexResult> {
  return new Promise((resolve) => {
    let child: ChildProcess | undefined;
    let buffer = "";
    let bytes = 0;
    const decoder = new StringDecoder("utf8");
    let stage: "initialize" | "limits" | "done" = "initialize";
    const finish = (result: CodexResult) => {
      if (stage === "done") return;
      stage = "done";
      buffer = "";
      clearTimeout(timer);
      resolve(result);
      const c = child;
      if (!c) return;
      // Stdin EOF first: on older Node or Windows the npm wrapper spawns the native binary, and killing only
      // the wrapper could orphan it. Escalate only if the process ignores EOF.
      c.stdin?.end();
      if (c.exitCode !== null || c.signalCode !== null) return;
      let kill: NodeJS.Timeout | undefined;
      const term = setTimeout(() => {
        c.kill("SIGTERM");
        kill = setTimeout(() => c.kill("SIGKILL"), grace * 2).unref();
      }, grace).unref();
      c.once("exit", () => (clearTimeout(term), clearTimeout(kill)));
    };
    const fail = (failure: CodexFailure) => finish({ rows: [], failure });
    const send = (message: object) => child?.stdin?.write(JSON.stringify(message) + "\n");
    const timer = setTimeout(() => fail("timeout"), timeout);
    try {
      child = start("codex", ["app-server"], { cwd: os.homedir(), stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    } catch (error) {
      return fail((error as { code?: string }).code === "ENOENT" ? "missing" : "command");
    }
    child.on("error", (error: NodeJS.ErrnoException) => fail(error.code === "ENOENT" ? "missing" : "command"));
    child.on("exit", () => fail("command"));
    child.stdin?.on("error", () => fail("command"));
    child.stdout?.on("error", () => fail("command"));
    // After finishing, output is still drained so the process never blocks on a full pipe, but nothing is kept.
    child.stdout?.on("data", (chunk: Buffer) => {
      if (stage === "done") return;
      // The cap counts every raw byte received, including lines already parsed.
      bytes += chunk.length;
      if (bytes > 256 * 1024) return fail("format");
      buffer += decoder.write(chunk);
      // Every path that finishes also returns, so the loop never runs past a result.
      for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        let message: { id?: unknown; result?: unknown; error?: { message?: unknown } } | null;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (!message || typeof message !== "object") continue;
        // Each response is used once and only in order; early or repeated ids are ignored.
        if (message.id === 1 && stage === "initialize") {
          if (message.error) return fail("command");
          stage = "limits";
          send({ method: "initialized" });
          send({ method: "account/rateLimits/read", id: 2, params: null });
        } else if (message.id === 2 && stage === "limits") {
          // The error text can name the account, so only its category leaves this function.
          if (message.error) return fail(/auth|log(ged)? ?in|sign/i.test(String(message.error.message)) ? "auth" : "command");
          const rows = codexLiveWindows(message.result, Date.now());
          return finish(rows.length ? { rows } : { rows, failure: "format" });
        }
      }
    });
    send({ method: "initialize", id: 1, params: { clientInfo: { name: "repospend", title: "RepoSpend", version: "1" } } });
  });
}

// Examine bounded tails of recent rollouts. Never blend windows across observations.
function latestCodex() {
  const base = path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "sessions");
  let latest: CapacityWindow[] = [];
  // A resumed thread keeps its original folder. Rank files by modification time.
  const files = fs
    .readdirSync(base, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && f.name.endsWith(".jsonl"))
    .flatMap((f) => {
      const file = path.join(f.parentPath, f.name);
      try {
        return [{ file, stat: fs.statSync(file) }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
    .slice(0, 32);
  for (const { file, stat } of files) {
    if (stat.mtimeMs < (latest[0]?.observed ?? 0)) continue;
    let fd: number | undefined;
    try {
      fd = fs.openSync(file, "r");
      const tail = Buffer.alloc(Math.min(stat.size, 256 * 1024));
      fs.readSync(fd, tail, 0, tail.length, stat.size - tail.length);
      for (const line of tail.toString().split("\n").reverse()) {
        const rows = codexWindows(line);
        if (!rows.length) continue;
        if (rows[0]!.observed > (latest[0]?.observed ?? 0)) latest = rows;
        break;
      }
    } catch {
      continue;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
  return latest;
}

export function agyWindows(json: string, observed: number): CapacityWindow[] {
  const text = JSON.parse(json).response;
  if (typeof text !== "string") return [];
  return text.split(/\r?\n/).flatMap((line) => {
    const [pool, window, value, date] = line.split("\t").map((s) => s.trim());
    if (
      !pool ||
      !/^(Gemini Models|Claude and GPT models)$/i.test(pool) ||
      !window ||
      !/^(Weekly|Five Hour) Limit Remaining$/i.test(window) ||
      !value?.match(/^\d+(\.\d+)?%$/)
    )
      return [];
    const remaining = parseFloat(value);
    return percent(remaining)
      ? [
          {
            provider: "Antigravity",
            pool,
            window: window.split(" Limit")[0]!,
            remaining,
            observed,
            reset: date && Number.isFinite(Date.parse(date)) ? Date.parse(date) : null,
          },
        ]
      : [];
  });
}

function resetTime(line: string, observed: number) {
  const m = line.match(/resets (\w{3}) (\d+) at (\d+)(?::(\d+))?(am|pm) \(([^)]+)\)/i);
  if (!m || m[6] !== Intl.DateTimeFormat().resolvedOptions().timeZone) return null;
  const date = new Date(m[1] + " " + m[2] + ", " + new Date(observed).getFullYear());
  date.setHours((Number(m[3]) % 12) + (m[5]?.toLowerCase() === "pm" ? 12 : 0), Number(m[4] ?? 0));
  if (date.getTime() < observed - 180 * 86400000) date.setFullYear(date.getFullYear() + 1);
  return Number.isFinite(date.getTime()) ? date.getTime() : null;
}
export function claudeWindows(text: string, observed: number): CapacityWindow[] {
  if (!text.includes("using your subscription")) return [];
  return text.split(/\r?\n/).flatMap((line) => {
    const match = line.match(/^Current (session|week)(?: \(([\w .-]{1,32})\))?: (\d+(?:\.\d+)?)% used/);
    if (!match || !percent(Number(match[3]))) return [];
    return [
      {
        provider: "Claude Code",
        pool: match[2] ?? "Account",
        window: match[1] === "session" ? "Session" : "Weekly",
        remaining: 100 - Number(match[3]),
        observed,
        reset: resetTime(line, observed),
      },
    ];
  });
}

const execute = promisify(execFile);
export async function runUsageCommand(name: string, args: string[], timeout = 12000) {
  const pending = execute(name, args, { cwd: os.homedir(), timeout, maxBuffer: 128 * 1024, windowsHide: true });
  // Claude waits for piped input even when /usage was passed as an argument.
  pending.child.stdin?.end();
  return (await pending).stdout;
}
type ClaudeResult = { rows: CapacityWindow[]; failure?: CapacityReport["claudeFailure"] };
export async function claudeUsage(command = runUsageCommand): Promise<ClaudeResult> {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_BASE_URL) {
    return { rows: [], failure: "environment" };
  }
  try {
    const auth = JSON.parse(await command("claude", ["auth", "status"]));
    if (!auth?.loggedIn || auth.authMethod !== "claude.ai" || !auth.subscriptionType || auth.apiProvider !== "firstParty") {
      return { rows: [], failure: "auth" };
    }
    const text = await command("claude", [
      "--safe-mode",
      "--strict-mcp-config",
      "--no-session-persistence",
      "--settings",
      '{"fastMode":false}',
      "--tools",
      "",
      "-p",
      "/usage",
    ], 30000);
    const rows = claudeWindows(text, Date.now());
    return rows.length ? { rows } : { rows, failure: "format" };
  } catch (error) {
    const err = error as { killed?: boolean; code?: string; stdout?: string };
    if (err.killed && !err.code) return { rows: [], failure: "timeout" };
    if (err.code === "ENOENT") return { rows: [], failure: "missing" };
    if (error instanceof SyntaxError) return { rows: [], failure: "format" };
    // Signed-out versions of Claude can exit nonzero with a JSON status.
    if (err.stdout && /"loggedIn"\s*:\s*false/.test(err.stdout)) return { rows: [], failure: "auth" };
    return { rows: [], failure: "command" };
  }
}

const liveCurrent = (live: CapacityWindow[], failed: boolean, now: number) => live.length > 0 && !failed && now - live[0]!.observed <= 1800000;
// Pick one whole Codex observation, keeping its own time; windows from different sources never mix.
// A successful live reading wins while it is current (30 minutes, like the page): a newer log line can come from
// another session or account. After a failed check or once it is old, the newer observation wins and is labeled.
export function pickCodex(live: CapacityWindow[], log: CapacityWindow[], liveFailed = false, now = Date.now()) {
  if (liveCurrent(live, liveFailed, now)) return { rows: live, source: "app-server" as const };
  if (live.length && live[0]!.observed >= (log[0]?.observed ?? 0)) return { rows: live, source: "app-server" as const };
  return log.length ? { rows: log, source: "log" as const } : { rows: [] };
}
type Readers = { claude: () => Promise<ClaudeResult>; agy: () => Promise<CapacityWindow[]>; codex: () => Promise<CodexResult> };
const localReaders: Readers = {
  claude: () => claudeUsage(),
  agy: async () => agyWindows(await runUsageCommand("agy", ["usage", "--json"]), Date.now()),
  codex: () => codexUsage(),
};
// Just under the dashboard's one-minute timer, so timer drift never skips a tab's own next check.
const automaticGapMs = 55_000;
export function createCapacity(read: Readers = localReaders, readLog = latestCodex) {
  let claudeFailure: CapacityReport["claudeFailure"];
  let codexFailure: CapacityReport["codexFailure"];
  let checkedAt: number | undefined;
  let startedAt: number | undefined;
  const running = new Map<string, Promise<void>>();
  // The last successful reading per provider, each with its own observed time. A failed check never replaces or redates it.
  const live = new Map<string, CapacityWindow[]>();
  const failed = new Set<string>();
  const settle = (provider: string, rows: CapacityWindow[]) => {
    if (rows.length) live.set(provider, rows);
    if (rows.length) failed.delete(provider);
    else failed.add(provider);
  };
  // One check per provider at a time. A provider that already answered is asked again even while a slower one is still busy.
  const once = (provider: string, start: () => Promise<void>) => {
    const pending = running.get(provider) ?? start().finally(() => running.delete(provider));
    running.set(provider, pending);
    return pending;
  };
  // Each provider publishes as soon as it answers, so a slow one never holds back the others.
  const check = () => Promise.all([
    once("Claude Code", () => read.claude().catch((): ClaudeResult => ({ rows: [], failure: "command" })).then(({ rows, failure }) => {
      claudeFailure = failure;
      settle("Claude Code", rows);
    })),
    once("Antigravity", () => read.agy().catch(() => []).then((rows) => settle("Antigravity", rows))),
    once("Codex", () => read.codex().catch((): CodexResult => ({ rows: [], failure: "command" })).then(({ rows, failure }) => {
      codexFailure = failure;
      if (rows.length) live.set("Codex", rows);
    })),
  ]).then(() => { checkedAt = Date.now(); });

  /**
   * `update` checks every provider now, joining any still being asked. An `automatic` one from another tab within the
   * same minute waits for the check already made instead of repeating it. Without `update`, the last readings return at once.
   */
  return async function capacity(update: boolean, automatic = false): Promise<CapacityReport> {
    if (update) {
      if (automatic && startedAt !== undefined && Date.now() - startedAt < automaticGapMs) await Promise.all(running.values());
      else {
        startedAt = Date.now();
        await check();
      }
    }
    const codexLive = live.get("Codex") ?? [];
    let log: CapacityWindow[] = [];
    // Session logs can only win once the live reading is old or its check failed, so skip them otherwise.
    if (!liveCurrent(codexLive, codexFailure !== undefined, Date.now())) {
      try {
        log = readLog();
      } catch {
        /* Missing or changing rollout. */
      }
    }
    const codex = pickCodex(codexLive, log, codexFailure !== undefined);
    const windows = [...codex.rows, ...(live.get("Claude Code") ?? []), ...(live.get("Antigravity") ?? [])];
    return {
      ...capacitySources(),
      ...(checkedAt ? { checkedAt } : {}),
      failed: [...failed],
      ...(claudeFailure ? { claudeFailure } : {}),
      ...(codexFailure ? { codexFailure } : {}),
      ...(codex.source ? { codexSource: codex.source } : {}),
      windows,
      unavailable: ["Codex", "Claude Code", "Antigravity"].filter((p) => !windows.some((w) => w.provider === p)),
    };
  };
}
export const capacity = createCapacity();
