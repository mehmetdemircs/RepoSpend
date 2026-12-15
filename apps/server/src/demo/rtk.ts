import type { NormalizedUsage, RtkGain, UsageFilters } from "@repospend/types";
import { summarizeReductions, type Command, type Hook, type Recall } from "../reduction-report.js";

// Both demo builds use the local report rules without opening a database.
export function demoReductions(sessions: NormalizedUsage[], filters: UsageFilters) {
  const commands: Command[] = [], hooks: Hook[] = [], recalls: Recall[] = [];
  const repos = new Map<string, string>();
  let n = 0;
  for (const s of sessions) {
    if (!s.startedAt || !s.repoRoot) continue;
    repos.set(s.repoRoot, s.repoName);
    const count = Math.ceil((s.shellCommandCount ?? 0) / 2);
    for (let i = 0; i < count; i++) {
      n++;
      const time = Date.parse(s.startedAt) + Math.floor((s.durationMs ?? 0) * i / count);
      const stamp = new Date(time).toISOString();
      const cmd = ["git diff", "rg import", "pnpm test", "ls", "git status"][n % 5]!;
      const input = n % 17 === 0 ? 14300 : 250 + (n * 673) % 5100;
      const output = n % 17 === 0 ? 8200 : n % 13 === 0 ? input + 35 : Math.floor(input * (0.12 + (n % 6) / 10));
      commands.push({ id: n, timestamp: stamp, project_path: s.repoRoot, original_cmd: cmd,
        rtk_cmd: "rtk " + cmd, input_tokens: input, output_tokens: output, invocation_id: String(n) });
      if (s.sourceClient === "claude") hooks.push({ timestamp: stamp, project_path: s.repoRoot, raw_cmd: cmd, tool_use_id: "toolu_" + n });
      if (n % 11 === 0) recalls.push({ timestamp: new Date(time + 10000).toISOString(), project_path: s.repoRoot, output_tokens: 380, source_invocation_id: String(n) });
    }
  }
  return summarizeReductions(commands, hooks, recalls, filters, dir => ({ repoRoot: dir, repoName: repos.get(dir)! }));
}

let gain: RtkGain | undefined;
export function demoGain(sessions: NormalizedUsage[]): RtkGain {
  if (gain) return gain;
  const { total, families } = demoReductions(sessions, {});
  const saved = String(total.gross);
  const rate = Number((100 * total.gross / total.input).toFixed(1));
  const topCommands = families.map(row => ({
    command: row.label, count: row.eligible, saved: String(row.gross),
    averageSavedPercent: Number((100 * row.gross / row.input).toFixed(1)), time: undefined,
  }));
  const recentCommands = ["rg import", "git diff", "pnpm test"];
  gain = {
    available: true, rtkDetected: true, rtkVersion: "rtk-demo 1.3", rtkCodexHookStatus: "active",
    rtkLastActivityAt: "2026-12-15T18:42:00.000Z", rtkDataSource: "fictional demo data",
    totalCommands: total.eligible, inputTokens: String(total.input), outputTokens: String(total.output),
    tokensSaved: saved, savedPercent: rate, totalExecTime: undefined, averageExecTime: undefined,
    rtkTokensSaved: saved, rtkSavingsRate: rate, rtkCommandsProcessed: total.eligible,
    rtkAverageCommandRuntime: undefined, rtkTopSavingsCommands: topCommands, rtkRecentActivity: recentCommands,
    rtkDiscoverAvailable: true, rtkDiscoverError: undefined, rtkDiscoverSummary: "Fictional command history",
    rtkCoverageGaps: [{ command: "cat", count: 21, rtkEquivalent: "rtk sed", status: "easy win", estimatedSavings: "12K" }],
    rtkUnhandledCommands: [{ command: "palantirctl inspect", count: 5, example: "palantirctl inspect eye-of-sauron-alerts" }],
    topCommands, recentCommands, raw: "RepoSpend LOTR demo RTK output", error: undefined,
  };
  return gain;
}
