import { createHash } from "node:crypto";
import path from "node:path";
import type { ToolSignals } from "@repospend/types";

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}
function hash(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}
function blank(): ToolSignals {
  return { opaqueCalls: 0, reads: [], commands: [], large: 0, compactions: 0, errors: 0 };
}

// Associate transcript events with the next timed request in the same file.
// Keep only fingerprints and counts. No tool arguments enter the analysis response.
export function attachSignals(
  records: unknown[],
  requests: { timestamp?: string | undefined; signals?: ToolSignals | undefined }[],
  cwd: string,
  claude = false,
  seen = new Set<string>(),
) {
  if (!requests.length) return;
  const timed = requests
    .flatMap((request) => {
      const time = Date.parse(request.timestamp ?? "");
      return Number.isFinite(time) ? [{ request, time }] : [];
    })
    .sort((a, b) => a.time - b.time);
  if (!timed.length) return;
  let effort: string | undefined;

  for (const row of records) {
    const r = object(row);
    const p = claude ? r : object(r.payload);
    if (r.type === "turn_context" || claude) {
      const next =
        p.effort ?? p.reasoning_effort ?? p.effortLevel ?? object(object(p.collaboration_mode).settings).reasoning_effort;
      if (typeof next === "string" && /^(none|minimal|low|medium|high|xhigh|max|ultra)$/.test(next)) effort = next;
      else {
        effort = undefined;
      }
    }
    const time = Date.parse(String(r.timestamp ?? ""));
    if (!Number.isFinite(time)) continue;
    let lo = 0,
      hi = timed.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (timed[mid]!.time < time) lo = mid + 1;
      else hi = mid;
    }
    const entry = timed[Math.min(lo, timed.length - 1)]!;
    const s = (entry.request.signals ??= blank());
    // Only a record at the usage timestamp can label that request. An
    // intervening tool event must not preassign effort to the next turn.
    if (entry.time === time) {
      if (effort) s.effort = effort;
      else delete s.effort;
    }
    if (claude && typeof r.uuid === "string") {
      const id = "record:" + r.uuid;
      if (seen.has(id)) continue;
      seen.add(id);
    }
    if (claude && r.subtype === "compact_boundary") s.compactions++;
    const content = object(r.message).content;
    for (const raw of claude ? (Array.isArray(content) ? content : []) : [p]) {
      const tool = object(raw);
      if (tool.type === "tool_result" || tool.type === "function_call_output" || tool.type === "custom_tool_call_output") {
        if (typeof tool.tool_use_id === "string") {
          const resultId = "result:" + tool.tool_use_id;
          if (seen.has(resultId)) continue;
          seen.add(resultId);
        }
        const out = tool.output ?? tool.content;
        if (
          (typeof out === "string" && out.length > 30000) ||
          (Array.isArray(out) && out.reduce((n, x) => n + String(object(x).text ?? "").length, 0) > 30000)
        )
          s.large++;
        if (tool.is_error === true) s.errors++;
        continue;
      }
      if (tool.type === "custom_tool_call" && tool.name === "exec" && typeof tool.input === "string") {
        const literals = literalCommands(tool.input);
        if (!literals.length) s.opaqueCalls++;
        for (const literal of literals) recordCommand(s, literal.workdir ?? cwd, literal.cmd);
        continue;
      }
      if (tool.type !== "function_call" && tool.type !== "tool_use") continue;
      const id = tool.id ?? tool.call_id;
      if (typeof id === "string") {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      let args = object(tool.input ?? tool.arguments);
      if (typeof tool.arguments === "string") {
        try {
          args = object(JSON.parse(tool.arguments));
        } catch {
          continue;
        }
      }
      const dir = typeof args.workdir === "string" ? args.workdir : cwd;
      const file = args.file_path ?? args.path;
      if ((tool.name === "Read" || tool.name === "read_file") && typeof file === "string") {
        s.reads.push(hash(JSON.stringify([path.resolve(dir, file), args.offset, args.limit, args.pages])));
      }
      const cmd = args.cmd ?? args.command;
      if (typeof cmd === "string" && ["Bash", "exec_command", "shell_command"].includes(String(tool.name))) {
        recordCommand(s, dir, cmd);
      }
    }
  }
}

export { efficiency } from "./efficiency-report.js";

function recordCommand(s: ToolSignals, dir: string, cmd: string) {
  const key = hash(dir + "\0" + cmd.trim());
  if (/^(rtk\s+)?(cat|head|tail|read|sed\s+-n)\s+[^;&|<>\n]+$/.test(cmd.trim())) s.reads.push(key);
  else s.commands.push(key);
}

// Recognise plain string literals only. Never evaluate transcript JavaScript.
function literalCommands(input: string) {
  const result: { cmd: string; workdir?: string }[] = [];
  for (const match of input.matchAll(/\btools\.exec_command\s*\(\s*\{([^{}]{1,8192})\}\s*\)/g)) {
    const args = match[1]!;
    const get = (key: string) => {
      const pattern = new RegExp(
        '(?:^|,)\\s*"?' + key + '"?\\s*:\\s*("(?:[^"\\\\]|\\\\.)*"|\'[^\'\\\\]*\'|`[^`\\\\]*`)\\s*(?=,|$)',
      );
      const raw = pattern.exec(args)?.[1];
      if (!raw || raw.includes("${")) return;
      try {
        return raw.startsWith('"') ? (JSON.parse(raw) as string) : raw.slice(1, -1);
      } catch {
        return;
      }
    };
    const cmd = get("cmd"),
      workdir = get("workdir");
    if (cmd && (!args.includes("workdir") || workdir)) result.push({ cmd, ...(workdir ? { workdir } : {}) });
  }
  return result;
}
