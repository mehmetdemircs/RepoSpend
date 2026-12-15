import { lowerBound, upperBound } from "@repospend/core";
import type { Reduction, ReductionReport, UsageFilters } from "@repospend/types";

function empty(label: string): Reduction {
  return { label, eligible: 0, input: 0, output: 0, gross: 0, oversized: 0, largestOutput: 0 };
}
function bucket(map: Map<string, Reduction>, key: string, label = key) {
  const row = map.get(key) ?? empty(label);
  map.set(key, row);
  return row;
}
function sorted(map: Map<string, Reduction>) {
  return [...map.values()].sort((a, b) => b.gross - a.gross || b.eligible - a.eligible);
}
function valid(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}
function family(cmd: string) {
  const name =
    cmd
      .trim()
      .replace(/^rtk\s+/, "")
      .split(/\s/)[0] ?? "";
  return /^(git|rg|grep|ls|cat|find|read|test|npm|pnpm|cargo|diff|log|proxy|curl|pytest|go|tsc|docker|head|tail|sed|wc|xcodebuild)$/.test(
    name,
  )
    ? name
    : "Other";
}

export type Command = {
  id: number;
  timestamp: string;
  project_path: string;
  original_cmd: string;
  rtk_cmd: string;
  input_tokens: number;
  output_tokens: number;
  invocation_id: string | null;
};
export type Hook = { timestamp: string; project_path: string; raw_cmd: string; tool_use_id: string };
type Candidate = { time: number; tool_use_id: string; matches: number };
function lowerIndex(list: Candidate[], time: number) {
  let lo = 0,
    hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (list[mid]!.time < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
export type Recall = { timestamp: string; project_path: string; output_tokens: number; source_invocation_id: string | null };

// Require a unique match in both directions, across the entire history before filters.
// Timing is circumstantial evidence even with an identical command and working directory.
export function summarizeReductions(
  commands: Iterable<Command>, decisions: Iterable<Hook>, recalls: Iterable<Recall> | null,
  filters: UsageFilters, resolve: (dir: string) => { repoRoot: string; repoName: string; worktreeRoot?: string | undefined } | null,
): ReductionReport {
  const hooks = new Map<string, Candidate[]>();
  for (const h of decisions) {
    if (!h.raw_cmd || !h.project_path) continue;
    const key = h.project_path + "\0" + h.raw_cmd;
    const list = hooks.get(key) ?? [];
    const time = Date.parse(h.timestamp);
    if (Number.isFinite(time)) list.push({ time, tool_use_id: h.tool_use_id, matches: 0 });
    hooks.set(key, list);
  }
  for (const list of hooks.values()) list.sort((a, b) => a.time - b.time);
  const from = lowerBound(filters.from ?? "") ?? -Infinity;
  const to = upperBound(filters.to ?? "") ?? Infinity;
  const selected = [filters.repo ?? []].flat();
  const paths = new Map<string, { key: string; label: string; include: boolean }>();
  function repo(dir: string) {
    const cached = paths.get(dir);
    if (cached) return cached;
    const info = resolve(dir);
    const key = info?.repoRoot ?? "";
    const label = info?.repoName ?? "Unattributed";
    const result = {
      key,
      label,
      include: !selected.length || selected.some((v) => v === key || v === label || v === info?.worktreeRoot),
    };
    paths.set(dir, result);
    return result;
  }
  const total = empty("Total");
  const repos = new Map<string, Reduction>(),
    agents = new Map<string, Reduction>(),
    families = new Map<string, Reduction>();
  const pending: { hook: Candidate | undefined; input: number; output: number }[] = [];
  const origins = new Map<string, string | null>();
  let invalid = 0,
    earliest: number | null = null;
  function add(row: Reduction, input: number, output: number) {
    row.largestOutput = Math.max(row.largestOutput, output);
    // RTK 1.3 headline excludes entire commands above the input cap.
    if (input > 7500) {
      row.oversized++;
      return;
    }
    row.eligible++;
    row.input += input;
    row.output += output;
    row.gross += Math.max(0, input - output);
  }
  for (const c of commands) {
    const time = Date.parse(c.timestamp);
    const input = c.input_tokens,
      output = c.output_tokens;
    const candidates = hooks.get(c.project_path + "\0" + c.original_cmd);
    let hook: Candidate | undefined;
    if (candidates?.length && Number.isFinite(time)) {
      // Count overlapping time ranges by differences. Even ambiguous commands
      // invalidate every hook in range, without visiting the entire range.
      const left = lowerIndex(candidates, time - 3000);
      const right = lowerIndex(candidates, time + 3001);
      if (left < right) {
        candidates[left]!.matches++;
        if (right < candidates.length) candidates[right]!.matches--;
        if (right === left + 1) hook = candidates[left];
      }
    }
    const usable = Number.isFinite(time) && valid(input) && valid(output) && typeof c.rtk_cmd === "string";
    const inside = usable && time >= from && time <= to && repo(c.project_path).include;
    const id = c.invocation_id;
    if (id) origins.set(id, !origins.has(id) && inside && input <= 7500 ? c.project_path : null);
    if (!usable) {
      invalid++;
      continue;
    }
    earliest = Math.min(earliest ?? time, time);
    if (!inside) continue;
    const project = repo(c.project_path);
    add(total, input, output);
    const group = bucket(repos, project.key, project.label);
    group.repoKey = project.key || "Unattributed";
    add(group, input, output);
    add(bucket(families, family(c.rtk_cmd)), input, output);
    pending.push({ hook, input, output });
  }
  for (const list of hooks.values()) {
    let count = 0;
    for (const candidate of list) {
      count += candidate.matches;
      candidate.matches = count;
    }
  }
  for (const { hook, input, output } of pending) {
    const id = hook && hook.matches === 1 ? hook.tool_use_id : "";
    const label = id?.startsWith("toolu_") ? "Claude Code · inferred" : "Unattributed";
    add(bucket(agents, label), input, output);
  }
  let retrieved: number | null = null,
    unlinked = 0,
    linked = 0;
  if (recalls) {
    retrieved = 0;
    for (const r of recalls) {
      const time = Date.parse(r.timestamp);
      if (!Number.isFinite(time) || !valid(r.output_tokens)) {
        invalid++;
        continue;
      }
      if (time < from || time > to || !repo(r.project_path).include) continue;
      retrieved += r.output_tokens;
      if (r.project_path && r.source_invocation_id && origins.get(r.source_invocation_id) === r.project_path)
        linked += r.output_tokens;
      else unlinked += r.output_tokens;
    }
  }
  return {
    total,
    repos: sorted(repos),
    agents: sorted(agents),
    families: sorted(families),
    retrieved,
    linked,
    unlinked,
    invalid,
    earliest,
  };
}
