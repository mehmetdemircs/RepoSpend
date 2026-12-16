import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { claudeUsage, runUsageCommand, mergeUsage, agyWindows, claudeWindows, codexWindows } from "./capacity.js";
import { reductions } from "./reductions.js";
import { createServer } from "./server.js";

it("keeps oversized, negative, recovered and ambiguous rows separate", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE commands(id INTEGER PRIMARY KEY, timestamp,project_path,original_cmd,rtk_cmd,input_tokens,output_tokens,invocation_id);
 CREATE TABLE hook_decisions(timestamp,project_path,raw_cmd,tool_use_id);
 CREATE TABLE recall_events(timestamp,project_path,output_tokens,source_invocation_id);`);
    const day = "2026-12-12";
    const cmd = db.prepare("insert into commands values(null,?,?,?,'rtk cat secret',?,?,?)");
    for (const [input, output, id] of [
      [7500, 10, "a"],
      [7501, 9, "b"],
      [253644476, 8434, "b"],
      [2, 10, "c"],
      [7, 4, "c"],
    ] as const) {
      cmd.run(day, process.cwd(), id === "a" ? "secret" : "repeat", input, output, id);
    }
    cmd.run("2026-12-10", process.cwd(), "earlier", 20, 2, "d");
    for (const name of ["secret", "repeat"])
      db.prepare("insert into hook_decisions values(?,?,?,'toolu_test')").run(day, process.cwd(), name);
    for (const id of ["a", "b", "c", "d", null])
      db.prepare("insert into recall_events values(?,?,5,?)").run(day, process.cwd(), id);
    const report = reductions(db, { from: day, to: day });
    expect(report.total).toMatchObject({ eligible: 3, gross: 7493, oversized: 2, input: 7509, output: 24 });
    expect(report.agents.find((a) => a.label.includes("Claude"))?.eligible).toBe(1);
    expect(report.agents.reduce((n, r) => n + r.gross, 0)).toBe(report.total.gross);
    expect(report.repos.reduce((n, r) => n + r.input, 0)).toBe(report.total.input);
    expect(report).toMatchObject({ linked: 5, unlinked: 20, retrieved: 25 });
    expect(JSON.stringify(report)).not.toContain("secret");
    expect(reductions(db, { repo: ["not-an-existing-repo"] }).total.eligible).toBe(0);
  } finally {
    db.close();
  }
});

it("does not invent quota windows from unavailable or malformed sources", () => {
  expect(codexWindows("bad")).toEqual([]);
  expect(
    codexWindows(
      JSON.stringify({
        timestamp: "2026-12-12",
        payload: {
          rate_limits: {
            primary: { used_percent: 11, window_minutes: 10080, resets_at: 123 },
            secondary: { used_percent: 110, window_minutes: 300 },
          },
        },
      }),
    ),
  ).toMatchObject([{ remaining: 89, reset: 123000 }]);
  expect(claudeWindows("Current week: 45% used", 1)).toEqual([]);
  expect(claudeWindows("using your subscription\nCurrent week (all models): 45% used · resets tomorrow", 1)).toMatchObject([
    { remaining: 55, reset: null },
  ]);
  expect(
    agyWindows(
      JSON.stringify({ response: "Gemini Models\tFive Hour Limit Remaining\t78%\t\nOther\tWeekly Limit Remaining\t112%" }),
      1,
    ),
  ).toMatchObject([{ remaining: 78, reset: null }]);
});

it("blocks cross-origin refresh and non-local diagnostic reads", async () => {
  const app = createServer({ serveWeb: false });
  try {
    for (const url of ["/api/rtk", "/api/capacity", "/api/efficiency"])
      expect((await app.inject({ url, headers: { host: "bad.example" } })).statusCode).toBe(403);
    for (const origin of ["https://evil.example", "http://localhost:5001"])
      expect(
        (
          await app.inject({
            url: "/api/capacity",
            method: "POST",
            headers: { host: "localhost:2005", origin, "x-repospend-refresh": "usage" },
          })
        ).statusCode,
      ).toBe(403);
    expect((await app.inject({ url: "/api/capacity", method: "POST" })).statusCode).toBe(403);
  } finally {
    await app.close();
  }
});

it("keeps dated readings and identifies provider failures", () => {
  const old = claudeWindows("using your subscription\nCurrent session: 45% used", 1);
  const next = agyWindows(JSON.stringify({ response: "Gemini Models\tWeekly Limit Remaining\t75%" }), 2);
  expect(mergeUsage(old, [[], next])).toEqual({ failed: ["Claude Code"], reports: [...old, ...next] });
});

it("closes the usage command's input without waiting for the command to exit", async () => {
  const script = "process.stdin.on('end', () => console.log('closed')).resume()";
  expect(await runUsageCommand(process.execPath, ["-e", script], 3000)).toContain("closed");
});

it("checks Claude subscription access, extends only the usage timeout and returns safe errors", async () => {
  for (const key of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"]) vi.stubEnv(key, "");
  try {
    const command = vi.fn<typeof runUsageCommand>();
    const auth = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro", apiProvider: "firstParty" });
    command.mockResolvedValueOnce(auth).mockResolvedValueOnce("using your subscription\nCurrent week: 4% used");
    expect(await claudeUsage(command)).toMatchObject({ rows: [{ remaining: 96 }] });
    expect(command).toHaveBeenNthCalledWith(1, "claude", ["auth", "status"]);
    expect(command).toHaveBeenNthCalledWith(2, "claude", expect.arrayContaining(["/usage"]), 30000);
    for (const [error, failure] of [
      [{ killed: true, code: null }, "timeout"],
      [{ code: "ENOENT" }, "missing"],
      [{ code: 1, stdout: '{"loggedIn":false}' }, "auth"],
      [{ code: 1, stderr: "private" }, "command"],
    ] as const) {
      command.mockResolvedValueOnce(auth).mockRejectedValueOnce(error);
      expect(await claudeUsage(command)).toEqual({ rows: [], failure });
    }
    command.mockResolvedValueOnce(auth).mockResolvedValueOnce("private output");
    expect(await claudeUsage(command)).toEqual({ rows: [], failure: "format" });
    command.mockReset().mockResolvedValueOnce('{"loggedIn":false}');
    expect(await claudeUsage(command)).toEqual({ rows: [], failure: "auth" });
    expect(command).toHaveBeenCalledTimes(1);
    vi.stubEnv("ANTHROPIC_API_KEY", "fixture");
    expect(await claudeUsage(command)).toEqual({ rows: [], failure: "environment" });
    expect(command).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllEnvs();
  }
});
