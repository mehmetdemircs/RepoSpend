import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CostAnalysisResponse, DashboardResponse } from "@repospend/types";
import { parseGitLog, readCommitInput, readGitCommits } from "./git-commits.js";
import { createServer } from "./server.js";

describe("cost analysis API (seeded demo)", () => {
  let previousDemo: string | undefined;

  beforeEach(() => {
    previousDemo = process.env.REPOSPEND_DEMO_DATA;
    process.env.REPOSPEND_DEMO_DATA = "lotr";
  });

  afterEach(() => {
    if (previousDemo === undefined) delete process.env.REPOSPEND_DEMO_DATA;
    else process.env.REPOSPEND_DEMO_DATA = previousDemo;
  });

  async function get<T>(url: string, host = "localhost:2005"): Promise<{ status: number; body: T }> {
    const app = createServer({ serveWeb: false });
    const response = await app.inject({ method: "GET", url, headers: { host } });
    await app.close();
    return { status: response.statusCode, body: response.json() as T };
  }

  it("reconciles with the dashboard and exposes every analysis section", async () => {
    const { body: dashboard } = await get<DashboardResponse>("/api/dashboard");
    const { status, body } = await get<CostAnalysisResponse>("/api/analysis");

    expect(status).toBe(200);
    expect(dashboard.sessions.some((session) => "pricingRequests" in session)).toBe(false);
    expect(new Set(dashboard.sessions.map((session) => session.sourceClient))).toEqual(new Set(["codex", "claude", "copilot", "antigravity", "gemini-cli", "opencode"]));
    expect(body.totals.sessionCount).toBe(dashboard.sessions.length);
    expect(body.totals.knownCostUsd).toBeCloseTo(body.totals.dashboardKnownCostUsd, 4);
    expect(body.granularity.request.sessions).toBe(body.totals.sessionCount);
    expect(body.weekly.previous.knownCostUsd).toBeGreaterThan(0);
    expect(body.weekly.current.knownCostUsd).toBeGreaterThan(0);
    expect(body.cache.totals.unknownDurationWriteTokens).toBe(120_000);
    expect(body.commits.status).toBe("ok");
    expect(body.commits.matchedCostUsd).toBeGreaterThan(0);
    expect(body.commits.unmatchedCostUsd).toBeGreaterThan(0);
    expect(body.tasks.taskCount).toBe(body.totals.sessionCount);
    expect(body.whatIf).toBeUndefined();
  });

  it("simulates a target model, switches to historical pricing, and keeps filters", async () => {
    const { body } = await get<CostAnalysisResponse>("/api/analysis?whatIf=gpt-6.2-astra&whatIfFrom=GPT-5.4&pricing=historical&source=codex");

    expect(body.pricingMode).toBe("historical");
    expect(body.whatIf?.targetModel).toBe("gpt-6.2-astra");
    expect(body.whatIf?.rows.map((row) => row.model)).toEqual(["GPT-5.4"]);
    expect(body.cache.bySource.map((row) => row.id)).toEqual(["codex"]);
  });

  it("matches the dashboard's source-scoped app labels when filtering by surface", async () => {
    const { body: options } = await get<DashboardResponse>("/api/dashboard?splitSourceApps=true");
    const scoped = options.sourceApps.find((app) => app.label.includes(" on ") || app.label === "GitHub Copilot CLI");
    expect(scoped).toBeDefined();
    const query = `splitSourceApps=true&sourceApp=${encodeURIComponent(scoped?.label ?? "")}`;
    const { body: dashboard } = await get<DashboardResponse>(`/api/dashboard?${query}`);
    const { body: analysis } = await get<CostAnalysisResponse>(`/api/analysis?${query}`);

    expect(dashboard.sessions.length).toBeGreaterThan(0);
    expect(analysis.totals.sessionCount).toBe(dashboard.sessions.length);
    expect(analysis.totals.knownCostUsd).toBeCloseTo(analysis.totals.dashboardKnownCostUsd, 4);
  });

  it("requires a loopback Host header", async () => {
    const { status } = await get("/api/analysis", "example.com");
    expect(status).toBe(403);
  });
});

describe("git commit reader", () => {
  let repo: string;

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-git-test-"));
    const env = { ...process.env, GIT_AUTHOR_DATE: "2026-12-10T12:00:00Z", GIT_COMMITTER_DATE: "2026-12-10T12:00:00Z" };
    execFileSync("git", ["init", "-q", repo]);
    fs.writeFileSync(path.join(repo, "a.txt"), "a");
    execFileSync("git", ["-C", repo, "add", "a.txt"]);
    execFileSync("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "Add a"], { env });
  });

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true });
  });

  it("reads commits in the window without writing to the repository", async () => {
    const before = listFiles(path.join(repo, ".git"));
    const commits = await readGitCommits(repo, Date.parse("2026-12-10T00:00:00Z"), Date.parse("2026-12-11T00:00:00Z"));

    expect(commits).toEqual([expect.objectContaining({ committedAtMs: Date.parse("2026-12-10T12:00:00Z"), subject: "Add a" })]);
    expect(listFiles(path.join(repo, ".git"))).toEqual(before);
    expect(await readGitCommits(repo, Date.parse("2026-12-11T00:00:00Z"), Date.parse("2026-12-12T00:00:00Z"))).toEqual([]);
  });

  it("rejects relative paths and non-repositories", async () => {
    expect(await readGitCommits("relative/path", 0, Date.now())).toBeUndefined();
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-plain-"));
    try {
      // Outside any repository, git fails and the repo counts as skipped.
      const input = await readCommitInput({ repos: [{ repoRoot: plain }], sinceMs: 0, untilMs: Date.now(), reposConsidered: 1 }, 24, async () => undefined);
      expect(input).toMatchObject({ reposSkipped: 1, reposConsidered: 1 });
      expect(input.byRepo.size).toBe(0);
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  });

  it("parses only well-formed log lines", () => {
    expect(parseGitLog(`${"a".repeat(40)}\u001f1765368000\u001fsubject\u001fwith separator\nnot-a-sha\u001f1\u001fx\n`)).toEqual([
      { sha: "a".repeat(40), committedAtMs: 1_765_368_000_000, subject: "subject\u001fwith separator" },
    ]);
  });
});

function listFiles(dir: string): string[] {
  return fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).sort();
}
