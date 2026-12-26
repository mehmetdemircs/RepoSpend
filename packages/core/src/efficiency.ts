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

/** Reduce a Codex record to what attachSignals reads, so tool output is not held for the whole session. */
export function codexSignalRecord(record: unknown): unknown {
  const r = object(record);
  const p = object(r.payload);
  const base = { type: r.type, timestamp: r.timestamp };
  if (r.type === "turn_context") {
    return { ...base, payload: { effort: p.effort, reasoning_effort: p.reasoning_effort, effortLevel: p.effortLevel, collaboration_mode: { settings: { reasoning_effort: object(object(p.collaboration_mode).settings).reasoning_effort } } } };
  }
  if (p.type === "function_call_output" || p.type === "custom_tool_call_output" || p.type === "tool_result") {
    return { ...base, payload: { type: p.type, tool_use_id: p.tool_use_id, is_error: p.is_error, output: isLargeOutput(p.output ?? p.content) } };
  }
  if (p.type === "custom_tool_call" && p.name === "exec" && typeof p.input === "string") {
    // Copy the matches: a slice would keep the full script in memory.
    const input = Buffer.from([...p.input.matchAll(commandCall)].map((match) => match[0]).join("\n")).toString();
    return { ...base, payload: { type: p.type, name: p.name, input } };
  }
  if (p.type === "function_call" || p.type === "tool_use") {
    const read = ["Read", "read_file", "Bash", "exec_command", "shell_command"].includes(String(p.name));
    return { ...base, payload: { type: p.type, name: p.name, id: p.id, call_id: p.call_id, ...(read ? { input: p.input, arguments: p.arguments } : {}) } };
  }
  return undefined;
}

/** The same reduction for a Claude record. Untimed records never reach a request, so they are dropped. */
export function claudeSignalRecord(record: unknown): unknown {
  const r = object(record);
  const time = Date.parse(String(r.timestamp ?? ""));
  if (!Number.isFinite(time)) return undefined;
  const content = object(r.message).content;
  const tools = Array.isArray(content) ? content.flatMap((item) => object(codexSignalRecord({ payload: item })).payload ?? []) : [];
  const effort = r.effort ?? r.reasoning_effort ?? r.effortLevel ?? object(object(r.collaboration_mode).settings).reasoning_effort;
  return {
    timestamp: new Date(time).toISOString(),
    uuid: typeof r.uuid === "string" ? r.uuid : undefined,
    ...(r.subtype === "compact_boundary" ? { subtype: r.subtype } : {}),
    ...(isEffort(effort) ? { effort } : {}),
    ...(tools.length ? { message: { content: tools } } : {}),
  };
}

/**
 * Replace tool arguments in slimmed Claude records with the fingerprints attachSignals would make, so nothing a command
 * or path contained is stored. Fingerprints depend on the session folder, which is only certain at the end of the file.
 */
export function fingerprintClaudeSignals(records: unknown[], cwd: string): unknown[] {
  return records.map((record) => {
    const r = object(record);
    const content = object(r.message).content;
    if (!Array.isArray(content)) return r;
    const text = (value: unknown) => (typeof value === "string" ? value : undefined);
    return {
      ...r,
      message: {
        content: content.map((item) => {
          const tool = object(item);
          if (typeof tool.output === "boolean") return { type: tool.type, tool_use_id: text(tool.tool_use_id), is_error: tool.is_error === true, output: tool.output };
          const found = blank();
          recordTool(found, tool, cwd);
          return { type: tool.type, id: text(tool.id ?? tool.call_id), fingerprints: { opaqueCalls: found.opaqueCalls, reads: found.reads, commands: found.commands } };
        }),
      },
    };
  });
}

const isEffort = (value: unknown): value is string => typeof value === "string" && /^(none|minimal|low|medium|high|xhigh|max|ultra)$/.test(value);

/** Slimmed records carry the answer instead of the output. */
function isLargeOutput(out: unknown): boolean {
  return out === true || (typeof out === "string" && out.length > 30000)
    || (Array.isArray(out) && out.reduce((n, x) => n + String(object(x).text ?? "").length, 0) > 30000);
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
      if (isEffort(next)) effort = next;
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
        if (isLargeOutput(tool.output ?? tool.content)) s.large++;
        if (tool.is_error === true) s.errors++;
        continue;
      }
      if (tool.type === "custom_tool_call") {
        recordTool(s, tool, cwd);
        continue;
      }
      if (tool.type !== "function_call" && tool.type !== "tool_use") continue;
      const id = tool.id ?? tool.call_id;
      if (typeof id === "string") {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      recordTool(s, tool, cwd);
    }
  }
}

/** Add one call's fingerprints, or those made before its arguments were dropped. */
function recordTool(s: ToolSignals, tool: Record<string, unknown>, cwd: string) {
  if (tool.fingerprints) {
    const found = tool.fingerprints as Pick<ToolSignals, "opaqueCalls" | "reads" | "commands">;
    s.opaqueCalls += found.opaqueCalls;
    s.reads.push(...found.reads);
    s.commands.push(...found.commands);
    return;
  }
  if (tool.type === "custom_tool_call") {
    if (tool.name !== "exec" || typeof tool.input !== "string") return;
    const literals = literalCommands(tool.input);
    if (!literals.length) s.opaqueCalls++;
    for (const literal of literals) recordCommand(s, literal.workdir ?? cwd, literal.cmd);
    return;
  }
  let args = object(tool.input ?? tool.arguments);
  if (typeof tool.arguments === "string") {
    try {
      args = object(JSON.parse(tool.arguments));
    } catch {
      return;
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

export { efficiency } from "./efficiency-report.js";

function recordCommand(s: ToolSignals, dir: string, cmd: string) {
  const key = hash(dir + "\0" + cmd.trim());
  if (/^(rtk\s+)?(cat|head|tail|read|sed\s+-n)\s+[^;&|<>\n]+$/.test(cmd.trim())) s.reads.push(key);
  else s.commands.push(key);
}

// Recognise plain string literals only. Never evaluate transcript JavaScript.
const commandCall = /\btools\.exec_command\s*\(\s*\{([^{}]{1,8192})\}\s*\)/g;
function literalCommands(input: string) {
  const result: { cmd: string; workdir?: string }[] = [];
  for (const match of input.matchAll(commandCall)) {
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
