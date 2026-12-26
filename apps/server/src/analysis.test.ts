import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CapacityReport, DashboardFilterOptions, EfficiencyResponse, ReductionReport, CostAnalysisResponse, DashboardResponse } from "@repospend/types";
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
    // The public walkthrough uses these seeded values. Recheck its copy and media when rates change.
    const demo = dashboard.sessions.filter(session => session.repoName === "one-ring-infra");
    expect(demo).toHaveLength(3);
    for (const stats of dashboard.sourceStats) {
      expect(stats.sessionsImported).toBe(dashboard.sessions.filter(row => row.sourceClient === stats.sourceId).length);
    }
    expect(demo.reduce((sum, session) => sum + (session.estimatedCostUsd ?? 0), 0).toFixed(2)).toBe("75.15");
    expect(demo.find(session => session.id === "lotr-session-001")?.estimatedCostUsd?.toFixed(2)).toBe("47.17");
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

  it("sends each session once and serves light filter options", async () => {
    const { body: dashboard } = await get<DashboardResponse>("/api/dashboard");
    expect(dashboard.repos.length).toBeGreaterThan(0);
    expect(dashboard.repos.some((repo) => "sessions" in repo)).toBe(false);
    for (const repo of dashboard.repos) {
      expect(dashboard.sessions.filter((session) => session.repoRoot === repo.id)).toHaveLength(repo.sessionCount);
    }
    const { body: options } = await get<DashboardFilterOptions>("/api/dashboard?optionsOnly=1");
    expect(options).not.toHaveProperty("sessions");
    expect(options.models.map((model) => model.id)).toEqual(dashboard.models.map((model) => model.id));
    expect(options.repos.map((repo) => repo.id)).toEqual(dashboard.repos.map((repo) => repo.id));
    expect(options.repos.some((repo) => "days" in repo)).toBe(false);
    expect(options.sourceTotals.reduce((sum, row) => sum + row.totalTokens, 0)).toBe(dashboard.summary.totalTokens);
    const { body: split } = await get<DashboardResponse>("/api/dashboard?splitSourceApps=true");
    expect(split.sourceApps.some((app) => /^(.+) on \1$/.test(app.label))).toBe(false);
  });

  it("shows a complete demo week with priced sessions and a quieter weekend", async () => {
    const { body } = await get<DashboardResponse>("/api/dashboard?from=2026-12-09&to=2026-12-15");
    expect(body.days).toHaveLength(7);
    expect(body.sessions.every(session => session.estimatedCostUsd !== undefined)).toBe(true);
    const days = new Map(body.days.map(day => [day.id, day.totalTokens]));
    expect(days.get("2026-12-14")).toBeGreaterThan(days.get("2026-12-13")!);
  });

  it("uses simulated account windows and filtered diagnostic evidence", async () => {
    const { body: capacity } = await get<CapacityReport>("/api/capacity");
    expect(new Set(capacity.windows.filter(w => w.window === "Weekly").map(w => w.provider)).size).toBe(3);
    expect(capacity.windows.every(w => w.reset && w.reset > w.observed)).toBe(true);
    const scope = "?repo=one-ring-infra&from=2026-12-09&to=2026-12-15";
    const { body: report } = await get<EfficiencyResponse>("/api/efficiency" + scope);
    expect(report.totals.knownCostUsd).toBeCloseTo(75.15, 2);
    expect(report.efficiency.tracked).toBeGreaterThan(0);
    const { body: rtk } = await get<ReductionReport>("/api/rtk" + scope);
    expect(rtk.repos.map(row => row.label)).toEqual(["one-ring-infra"]);
    expect(rtk.total.oversized).toBeGreaterThan(0);
    expect(rtk.total.eligible).toBeGreaterThan(0);
  });

  it("rejects stale browser tabs in either direction before reading or writing data", async () => {
    const app = createServer({ serveWeb: false });
    try {
      for (const mode of ["local", "demo"]) {
        if (mode === "demo") delete process.env.REPOSPEND_DEMO_DATA;
        for (const url of ["/api/dashboard", "/api/capacity", "/api/efficiency", "/api/rtk", "/api/analysis", "/api/export.json"]) {
          const reply = await app.inject({ url, headers: { "x-repospend-mode": mode } });
          expect(reply.statusCode).toBe(409);
        }
        const response = await app.inject({ method: "DELETE", url: "/api/settings/local-data", headers: { "x-repospend-mode": mode } });
        expect(response.statusCode).toBe(409);
      }
    } finally { await app.close(); }
  });

  it("exports only demo sessions and refuses writes to local settings", async () => {
    const app = createServer({ serveWeb: false });
    try {
      for (const ext of ["csv", "json"]) {
        const response = await app.inject({ url: "/api/export." + ext + "?repo=one-ring-infra" });
        expect(response.body).toContain("one-ring-infra");
        expect(response.body).not.toContain("pricingRequests");
        expect(response.body).not.toContain("shire-mobile");
      }
      for (const key of ["pricing", "config", "cache", "local-data"]) {
        const response = await app.inject({ method: ["pricing", "config"].includes(key) ? "PUT" : "DELETE",
          url: "/api/settings/" + key, headers: { host: "localhost:2005", origin: "http://localhost:2005" } });
        expect(response.statusCode).toBe(403);
        expect(response.body).toContain("read-only");
      }
    } finally { await app.close(); }
  });

  it("simulates a target model, switches to historical pricing, and keeps filters", async () => {
    const { body } = await get<CostAnalysisResponse>("/api/analysis?whatIf=gpt-6.2-sol&whatIfFrom=gpt-6.3-astra&pricing=historical&source=codex");

    expect(body.pricingMode).toBe("historical");
    expect(body.whatIf?.targetModel).toBe("gpt-6.2-sol");
    expect(body.whatIf?.rows.map((row) => row.model)).toEqual(["gpt-6.3-astra"]);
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
    // Keep background Git maintenance from racing the read-only file snapshot.
    execFileSync("git", ["-C", repo, "-c", "maintenance.auto=false", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "Add a"], { env });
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
      const input = await readCommitInput({ repos: [{ repoRoot: plain }], sinceMs: 0, untilMs: Date.now(), reposConsidered: 1 }, 24, undefined, async () => undefined);
      expect(input).toMatchObject({ reposSkipped: 1, reposConsidered: 1 });
      expect(input.byRepo.size).toBe(0);
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  });

  it("stops git when the request is dropped", async () => {
    const dropped = new AbortController();
    dropped.abort();
    // The same call without the signal finds the commit.
    expect(await readGitCommits(repo, Date.parse("2026-12-10T00:00:00Z"), Date.parse("2026-12-11T00:00:00Z"), dropped.signal)).toBeUndefined();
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
