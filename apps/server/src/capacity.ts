import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { capacitySources } from "./data.js";
import type { CapacityReport, CapacityWindow } from "@repospend/types";

function percent(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
}
export function codexWindows(line: string): CapacityWindow[] {
  if (!line.includes('"rate_limits"')) return [];
  try {
    const { timestamp, payload } = JSON.parse(line);
    const observed = Date.parse(timestamp);
    const limits = payload?.rate_limits;
    if (!Number.isFinite(observed) || !limits || (limits.limit_id && limits.limit_id !== "codex")) return [];
    return [limits.primary, limits.secondary].flatMap((w): CapacityWindow[] => {
      if (!percent(w?.used_percent) || !(w.window_minutes > 0)) return [];
      const minutes = Number(w.window_minutes);
      return [
        {
          provider: "Codex",
          pool: "Account",
          window: minutes === 10080 ? "Weekly" : minutes % 60 ? minutes + " min" : minutes / 60 + " hours",
          remaining: 100 - w.used_percent,
          observed,
          reset: Number.isFinite(w.resets_at) ? w.resets_at * 1000 : null,
        },
      ];
    });
  } catch {
    return [];
  }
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

export function mergeUsage(previous: CapacityWindow[], rows: CapacityWindow[][]) {
  const providers = ["Claude Code", "Antigravity"];
  const failed = providers.filter((_, i) => !rows[i]?.length);
  const reports = [...previous.filter((w) => failed.includes(w.provider)), ...rows.flat()];
  return { failed, reports };
}
let claudeFailure: CapacityReport["claudeFailure"];
let failed: string[] = [];
let reports: CapacityWindow[] = [];
let refresh: Promise<void> | undefined;
let refreshAvailableAt = 0;
export async function capacity(update: boolean): Promise<CapacityReport> {
  if (update && !refresh && Date.now() >= refreshAvailableAt) {
    refreshAvailableAt = Date.now() + 30000;
    refresh = Promise.all([
      claudeUsage(),
      runUsageCommand("agy", ["usage", "--json"])
        .then((s) => agyWindows(s, Date.now()))
        .catch(() => []),
    ])
      .then(([claude, agy]) => {
        claudeFailure = claude.failure;
        ({ reports, failed } = mergeUsage(reports, [claude.rows, agy]));
      })
      .finally(() => {
        refresh = undefined;
      });
  }
  // Navigation can start a read while an explicit refresh is still pending.
  if (refresh) await refresh;
  let codex: CapacityWindow[] = [];
  try {
    codex = latestCodex();
  } catch {
    /* Missing or changing rollout. */
  }
  const windows = [...codex, ...reports];
  return {
    ...capacitySources(),
    refreshAvailableAt,
    failed,
    ...(claudeFailure ? { claudeFailure } : {}),
    windows,
    unavailable: ["Codex", "Claude Code", "Antigravity"].filter((p) => !windows.some((w) => w.provider === p)),
  };
}
