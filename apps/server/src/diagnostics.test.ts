import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import { claudeUsage, runUsageCommand, createCapacity, agyWindows, claudeWindows, codexWindows, codexLiveWindows, codexUsage, pickCodex } from "./capacity.js";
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

it("keeps dated readings and identifies provider failures", async () => {
  const old = claudeWindows("using your subscription\nCurrent session: 45% used", 1);
  const next = agyWindows(JSON.stringify({ response: "Gemini Models\tWeekly Limit Remaining\t75%" }), 2);
  const claude = vi.fn().mockResolvedValueOnce({ rows: old }).mockResolvedValueOnce({ rows: [], failure: "timeout" });
  const agy = vi.fn().mockRejectedValueOnce(new Error("private")).mockResolvedValueOnce(next);
  const codex = vi.fn().mockResolvedValue({ rows: [], failure: "missing" });
  const capacity = createCapacity({ claude, agy, codex }, () => []);
  expect(await capacity(false)).toMatchObject({ failed: [], windows: [] });
  expect(claude).not.toHaveBeenCalled();
  expect(await capacity(true)).toMatchObject({ failed: ["Antigravity"], windows: old, checkedAt: expect.any(Number) });
  // No cooldown: the next check runs at once. The failed provider keeps its earlier observed time.
  expect(await capacity(true)).toMatchObject({ failed: ["Claude Code"], claudeFailure: "timeout", codexFailure: "missing", windows: [...old, ...next], unavailable: ["Codex"] });
});

it("shares one check between callers and publishes each provider as it answers", async () => {
  let finishClaude = (_: { rows: ReturnType<typeof claudeWindows> }) => {};
  const claude = vi.fn(() => new Promise<{ rows: ReturnType<typeof claudeWindows> }>((resolve) => { finishClaude = resolve; }));
  const next = agyWindows(JSON.stringify({ response: "Gemini Models\tWeekly Limit Remaining\t75%" }), 2);
  const agy = vi.fn(async () => next);
  const capacity = createCapacity({ claude, agy, codex: async () => ({ rows: [], failure: "missing" }) }, () => []);
  const checks = [capacity(true), capacity(true)];
  await new Promise(setImmediate);
  const early = await capacity(false);
  expect(early.windows).toEqual(next);
  expect(early.checkedAt).toBeUndefined();
  finishClaude({ rows: claudeWindows("using your subscription\nCurrent session: 45% used", 3) });
  for (const report of await Promise.all(checks)) expect(report.windows).toHaveLength(2);
  expect(claude).toHaveBeenCalledTimes(1);
  expect(agy).toHaveBeenCalledTimes(1);
});

it("answers automatic checks from other tabs with the last one, and always runs a manual check", async () => {
  vi.useFakeTimers();
  try {
    const rows = agyWindows(JSON.stringify({ response: "Gemini Models\tWeekly Limit Remaining\t75%" }), 2);
    let finishClaude = (_: { rows: ReturnType<typeof claudeWindows> }) => {};
    const claude = vi.fn(() => new Promise<{ rows: ReturnType<typeof claudeWindows> }>((resolve) => { finishClaude = resolve; }));
    const agy = vi.fn(async () => rows);
    const capacity = createCapacity({ claude, agy, codex: async () => ({ rows: [], failure: "missing" }) }, () => []);
    const tabs = [capacity(true, true), capacity(true, true)];
    await vi.advanceTimersByTimeAsync(0);
    expect(agy).toHaveBeenCalledTimes(1);
    // A manual one asks the provider that already answered again and joins the one still busy.
    const manual = capacity(true);
    expect([agy.mock.calls.length, claude.mock.calls.length]).toEqual([2, 1]);
    finishClaude({ rows: claudeWindows("using your subscription\nCurrent session: 45% used", 3) });
    for (const report of await Promise.all([...tabs, manual])) expect(report.windows).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(50_000);
    await capacity(true, true);
    expect(agy).toHaveBeenCalledTimes(2);
    // A tab's own next minute always checks.
    await vi.advanceTimersByTimeAsync(9_000);
    void capacity(true, true);
    expect(agy).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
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

// A fake `codex app-server`: replies per request id, records methods and signals, and exits on stdin EOF unless hung.
function appServer(reply: (id: number) => object | undefined, methods: string[] = [], options: { hung?: boolean; before?: string[] } = {}) {
  const signals: string[] = [];
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null as number | null, signalCode: null as string | null, signals });
  const exit = (code: number | null, signal: string | null) => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    Object.assign(child, { exitCode: code, signalCode: signal });
    child.emit("exit", code, signal);
  };
  Object.assign(child, { kill: (signal = "SIGTERM") => (signals.push(signal), signal === "SIGKILL" && exit(null, signal), true) });
  child.stdin.on("finish", () => options.hung || exit(0, null));
  for (const line of options.before ?? []) child.stdout.write(line + "\n");
  child.stdin.setEncoding("utf8").on("data", (chunk: string) => {
    for (const line of chunk.split("\n").filter(Boolean)) {
      const message = JSON.parse(line);
      methods.push(message.method + (message.params === null ? ":null" : ""));
      const body = message.id === undefined ? undefined : reply(message.id);
      if (body) child.stdout.write(JSON.stringify({ id: message.id, ...body }) + "\n");
    }
  });
  return child as typeof child & ChildProcess;
}
// The live probe's reply: a weekly-only account.
const weeklyOnly = { result: { rateLimits: { primary: { usedPercent: 87, windowDurationMins: 10080, resetsAt: 1797894291 }, secondary: null } } };

it("reads Codex limits from the app server without a model request and closes it with stdin EOF", async () => {
  const methods: string[] = [];
  let child: ReturnType<typeof appServer> | undefined;
  const start = vi.fn(() => (child = appServer((id) => (id === 1 ? { result: {} } : weeklyOnly), methods)));
  const result = await codexUsage(start, 1000);
  expect(start).toHaveBeenCalledWith("codex", ["app-server"], expect.objectContaining({ stdio: ["pipe", "pipe", "ignore"] }));
  expect(methods).toEqual(["initialize", "initialized", "account/rateLimits/read:null"]);
  // Weekly only: no short window is invented from the missing secondary slot.
  expect(result).toEqual({ rows: [expect.objectContaining({ provider: "Codex", pool: "Account", window: "Weekly", remaining: 13, reset: 1797894291000 })] });
  expect(child?.stdin.writableEnded).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(child?.exitCode).toBe(0);
  expect(child?.signals).toEqual([]);
});

it("ignores null lines and early, repeated or unknown responses", async () => {
  const methods: string[] = [];
  let reads = 0;
  const start = () => appServer((id) => {
    if (id === 1) return { result: {} };
    reads += 1;
    return weeklyOnly;
  }, methods, { before: ["null", "42", '"x"', "[]", JSON.stringify({ id: 2, result: { rateLimits: { primary: { usedPercent: 1, windowDurationMins: 300 } } } }), JSON.stringify({ method: "account/rateLimits/updated", params: {} })] });
  const result = await codexUsage(start, 1000);
  expect(result.rows.map((w) => w.remaining)).toEqual([13]);
  expect(methods).toEqual(["initialize", "initialized", "account/rateLimits/read:null"]);
  expect(reads).toBe(1);
});

it("escalates to SIGTERM then SIGKILL only when the app server ignores stdin EOF", async () => {
  let child: ReturnType<typeof appServer> | undefined;
  expect(await codexUsage(() => (child = appServer(() => undefined, [], { hung: true })), 10, 10)).toEqual({ rows: [], failure: "timeout" });
  expect(child?.stdin.writableEnded).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(child?.signals).toEqual(["SIGTERM", "SIGKILL"]);
  expect(child?.signalCode).toBe("SIGKILL");
});

it("classifies Codex app server failures without leaking their text", async () => {
  const cases: [Parameters<typeof codexUsage>[0], string][] = [
    [() => appServer((id) => id === 1 ? { result: {} } : { error: { message: "not logged in as person@example.com" } }), "auth"],
    [() => appServer((id) => id === 1 ? { result: {} } : { error: { message: "boom" } }), "command"],
    [() => appServer((id) => id === 1 ? { error: { message: "bad" } } : weeklyOnly), "command"],
    [() => appServer((id) => id === 1 ? { result: {} } : { result: { rateLimits: { limitId: "other", primary: { usedPercent: 1, windowDurationMins: 300 } } } }), "format"],
    [() => appServer((id) => id === 1 ? { result: {} } : { result: null }), "format"],
    [() => appServer(() => undefined), "timeout"],
    [() => { const c = appServer(() => undefined); process.nextTick(() => c.emit("error", Object.assign(Error("x"), { code: "ENOENT" }))); return c; }, "missing"],
    [() => { const c = appServer(() => undefined); process.nextTick(() => c.emit("exit", 1)); return c; }, "command"],
    [() => { const c = appServer(() => undefined); process.nextTick(() => c.stdout.emit("error", Error("EPIPE"))); return c; }, "command"],
    [() => { const c = appServer(() => undefined); process.nextTick(() => c.stdout.write("x".repeat(300 * 1024))); return c; }, "format"],
    [() => { throw Object.assign(Error("x"), { code: "ENOENT" }); }, "missing"],
  ];
  for (const [start, failure] of cases) expect(await codexUsage(start, 50, 5)).toEqual({ rows: [], failure });
});

it("caps Codex app server output by cumulative raw bytes, including parsed lines and multibyte text", async () => {
  // Each complete line of 4-byte characters is parsed and dropped under the cap, but four of them exceed 256 KiB.
  const line = JSON.stringify({ method: "note", params: "😀".repeat(20 * 1024) }) + "\n";
  expect(Buffer.byteLength(line)).toBeLessThan(256 * 1024);
  const flood = () => {
    const c = appServer(() => undefined);
    process.nextTick(() => { for (let i = 0; i < 4; i++) c.stdout.write(line); });
    return c;
  };
  expect(await codexUsage(flood, 200, 5)).toEqual({ rows: [], failure: "format" });
  // A multibyte character split across chunks still decodes.
  const split = () => {
    const c = appServer((id) => (id === 2 ? weeklyOnly : undefined));
    c.stdin.once("data", () => {
      const reply = Buffer.from(JSON.stringify({ id: 1, result: { note: "é" } }) + "\n");
      const at = reply.indexOf(0xc3) + 1;
      c.stdout.write(reply.subarray(0, at));
      c.stdout.write(reply.subarray(at));
    });
    return c;
  };
  expect((await codexUsage(split, 1000)).rows.map((w) => w.remaining)).toEqual([13]);
});

it("prefers per-limit Codex readings and never mixes live and log observations", () => {
  const live = codexLiveWindows({
    rateLimits: { limitId: "other", primary: { usedPercent: 99, windowDurationMins: 300 } },
    rateLimitsByLimitId: { codex: { primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: null }, secondary: { usedPercent: 20, windowDurationMins: 10080 } } },
  }, 5);
  expect(live.map((w) => [w.window, w.remaining, w.reset])).toEqual([["5 hours", 90, null], ["Weekly", 80, null]]);
  const log = [{ ...live[1]!, remaining: 50, observed: 9 }];
  // A current successful live reading beats a newer log line from another session (possibly another account).
  expect(pickCodex(live, log, false, 5 + 60_000)).toEqual({ rows: live, source: "app-server" });
  // Once the live reading is older than 30 minutes, or the latest check failed, the newer observation wins.
  expect(pickCodex(live, log, false, 5 + 1_800_001)).toEqual({ rows: log, source: "log" });
  expect(pickCodex(live, log, true, 10)).toEqual({ rows: log, source: "log" });
  expect(pickCodex(live, [{ ...log[0]!, observed: 1 }], true, 10)).toEqual({ rows: live, source: "app-server" });
  expect(pickCodex([], log, true)).toEqual({ rows: log, source: "log" });
  expect(pickCodex([], [])).toEqual({ rows: [] });
});
