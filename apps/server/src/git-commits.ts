import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { CommitInput, GitCommit } from "@repospend/core";

const execFileAsync = promisify(execFile);
const FIELD = "\u001f";

/**
 * Reads local commits read-only. Repo paths come from scanned sessions, never from request input.
 * Optional locks, fsmonitor hooks, signature checks, pagers and prompts are disabled so git cannot write or block.
 */
export async function readGitCommits(repoRoot: string, sinceMs: number, untilMs: number, signal?: AbortSignal, maxCommits = 500): Promise<GitCommit[] | undefined> {
  if (!path.isAbsolute(repoRoot) || repoRoot.includes("\0")) return undefined;
  try {
    if (!fs.statSync(repoRoot).isDirectory()) return undefined;
    const { stdout } = await execFileAsync("git", [
      "-C", repoRoot,
      "-c", "core.fsmonitor=false",
      "-c", "log.showSignature=false",
      "log", "--branches", "--no-merges",
      `--since=${new Date(sinceMs).toISOString()}`,
      `--until=${new Date(untilMs).toISOString()}`,
      `--max-count=${maxCommits}`,
      `--format=%H${FIELD}%ct${FIELD}%s`,
    ], {
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat" },
      timeout: 4000,
      ...(signal ? { signal } : {}),
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    return parseGitLog(stdout);
  } catch {
    return undefined;
  }
}

export function parseGitLog(stdout: string): GitCommit[] {
  return stdout.split("\n").flatMap((line) => {
    const [sha, seconds, ...subject] = line.split(FIELD);
    const committedAtMs = Number(seconds) * 1000;
    if (!sha || !/^[0-9a-f]{7,64}$/.test(sha) || !Number.isFinite(committedAtMs) || committedAtMs <= 0) return [];
    return [{ sha, committedAtMs, subject: subject.join(FIELD).slice(0, 200) }];
  });
}

export async function readCommitInput(
  targets: { repos: Array<{ repoRoot: string }>; sinceMs: number | undefined; untilMs: number | undefined; reposConsidered: number },
  windowHours: number,
  signal?: AbortSignal,
  reader: (repoRoot: string, sinceMs: number, untilMs: number, signal?: AbortSignal) => Promise<GitCommit[] | undefined> = readGitCommits,
): Promise<CommitInput> {
  const byRepo = new Map<string, GitCommit[]>();
  if (targets.sinceMs === undefined || targets.untilMs === undefined) return { byRepo, reposConsidered: targets.reposConsidered, reposSkipped: targets.repos.length, windowHours };
  const until = targets.untilMs + windowHours * 60 * 60 * 1000;
  const results = await Promise.all(targets.repos.map(async ({ repoRoot }) => [repoRoot, await reader(repoRoot, targets.sinceMs as number, until, signal)] as const));
  let reposSkipped = 0;
  for (const [repoRoot, commits] of results) {
    if (commits) byRepo.set(repoRoot, commits);
    else reposSkipped += 1;
  }
  return { byRepo, reposConsidered: targets.reposConsidered, reposSkipped, windowHours };
}
