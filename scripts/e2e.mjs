#!/usr/bin/env node
// Real end-to-end check of the packaged RepoSpend CLI + dashboard against a disposable HOME.
// Usage: pnpm build && pnpm test:e2e
//   E2E_ARTIFACTS=<dir>  screenshots + summary.json (default .logs/e2e/<timestamp>)
//   E2E_KEEP=1           keep the disposable HOME for inspection
// Never touches the real HOME: child processes get an isolated HOME/XDG/APPDATA and REPOSPEND_NO_OPEN=1.
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import { clearTimeout, setTimeout } from "node:timers";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { seedFixtures } from "./e2e-fixtures.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "dist", "cli.js");
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const artifacts = path.resolve(process.env.E2E_ARTIFACTS ?? path.join(root, ".logs", "e2e", new Date().toISOString().replace(/[:.]/g, "-")));
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-e2e-"));
const home = path.join(sandbox, "home");
const results = [];

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: ok ? "" : String(detail).slice(0, 500) });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok || !detail ? "" : ` — ${String(detail).slice(0, 300)}`}`);
  return Boolean(ok);
}

if (!fs.existsSync(cli) || !fs.existsSync(path.join(root, "web-dist", "index.html"))) {
  console.error("dist/cli.js or web-dist is missing. Run `pnpm build` first.");
  process.exit(1);
}
fs.mkdirSync(artifacts, { recursive: true });
fs.mkdirSync(home, { recursive: true });
const fixtures = seedFixtures(home);

// Whitelisted env only, so no real CODEX_HOME / CLAUDE_CONFIG_DIR / REPOSPEND_HOME / demo flags leak in.
// The dashboard checks providers when it opens and every minute. Only the test server preloads a child_process mock that
// answers Claude, Antigravity and the Codex app server with fixtures on every OS and fails anything unexpected.
const providerMock = path.join(root, "scripts", "e2e-providers.cjs");
const providerLog = path.join(sandbox, "provider-calls.log");
const env = {
  PATH: process.env.PATH,
  TMPDIR: path.join(sandbox, "tmp"),
  HOME: home,
  USERPROFILE: home,
  APPDATA: path.join(home, "AppData", "Roaming"),
  LOCALAPPDATA: path.join(home, "AppData", "Local"),
  XDG_CONFIG_HOME: path.join(home, ".config"),
  XDG_DATA_HOME: path.join(home, ".local", "share"),
  XDG_CACHE_HOME: path.join(home, ".cache"),
  LANG: "en_US.UTF-8",
  TZ: "UTC",
  REPOSPEND_NO_OPEN: "1",
};
fs.mkdirSync(env.TMPDIR, { recursive: true });

function snapshot() {
  const files = new Map();
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.set(path.relative(home, full), crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex"));
    }
  };
  fixtures.readOnlyRoots.forEach(walk);
  return files;
}
const before = snapshot();

function run(args) {
  const result = spawnSync(process.execPath, [cli, ...args], { env, cwd: home, encoding: "utf8", timeout: 120_000 });
  return { code: result.status, out: result.stdout ?? "", err: result.stderr ?? "" };
}
const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
const countBySource = (sessions) => sessions.reduce((counts, session) => ({ ...counts, [session.sourceClient]: (counts[session.sourceClient] ?? 0) + 1 }), {});
const hasRequestData = (text) => text.includes("pricingRequests");

let server;
try {
  // ---------- CLI ----------
  const help = run(["--help"]);
  check("cli help exits 0", help.code === 0, help.err);
  for (const id of ["antigravity", "gemini-cli", "opencode"]) check(`cli help lists --source ${id}`, help.out.includes(id), help.out);

  const scan = run(["scan"]);
  const scanned = json(scan.out);
  check("cli scan exits 0 with JSON", scan.code === 0 && scanned, scan.err || scan.out);
  for (const id of Object.keys(fixtures.sessions)) {
    const source = scanned?.sources?.find((item) => item.id === id);
    check(`cli scan reports source ${id} available`, source?.available, JSON.stringify(source ?? "missing"));
  }
  check("cli scan does not report opt-in cursor as available", !scanned?.sources?.find((item) => item.id === "cursor")?.available);

  const exported = run(["export", "--format", "json"]);
  const sessions = json(exported.out) ?? [];
  const counts = countBySource(sessions);
  check("cli export json exits 0", exported.code === 0 && Array.isArray(json(exported.out)), exported.err);
  for (const [id, min] of Object.entries(fixtures.sessions)) check(`cli export has >=${min} ${id} session(s)`, (counts[id] ?? 0) >= min, JSON.stringify(counts));
  check("cli scan sessionCount matches export", scanned?.sessionCount === sessions.length, `${scanned?.sessionCount} vs ${sessions.length}`);
  check("cli export omits in-memory pricingRequests", !hasRequestData(exported.out));
  for (const name of fixtures.repoNames) check(`cli export groups repo ${name}`, sessions.some((session) => session.repoName === name), [...new Set(sessions.map((s) => s.repoName))].join(", "));
  const priced = sessions.filter((session) => session.estimatedCostUsd !== undefined && session.estimatedCostUsd !== null);
  check("cli export prices known-model sessions", ["codex", "claude"].every((id) => priced.some((session) => session.sourceClient === id && session.estimatedCostUsd > 0)), JSON.stringify(priced.map((s) => [s.sourceClient, s.estimatedCostUsd])));
  const codexSession = sessions.find((session) => session.sourceClient === "codex");
  check("codex mixed-model session keeps per-model slices", (codexSession?.modelUsage?.length ?? 0) >= 2, JSON.stringify(codexSession?.modelUsage?.map((slice) => slice.model)));
  check("codex rebroadcast checkpoint not double-counted", codexSession?.inputTokens === 180_000, codexSession?.inputTokens);
  const claudeSession = sessions.find((session) => session.sourceClient === "claude" && session.id.includes("e2e-claude-0001"));
  // 2,000+40,000+10,000 (deduped) + 500+50,000+3,000 + untimed 300+1,000 = 106,800
  check("claude streamed duplicate deduped and untimed event kept", claudeSession?.inputTokens === 106_800, claudeSession?.inputTokens);

  const csv = run(["export", "--format", "csv"]);
  // Quoted fields may span lines (the long-title fixture does), so count records, not raw lines.
  const csvRecords = (text) => { let records = 1, quoted = false; for (const char of text.trim()) { if (char === '"') quoted = !quoted; else if (char === "\n" && !quoted) records += 1; } return records; };
  check("cli export csv has header + rows", csv.code === 0 && csvRecords(csv.out) === sessions.length + 1, csv.err || csv.out.split("\n")[0]);

  for (const id of ["opencode", "antigravity", "gemini-cli"]) {
    const filtered = json(run(["export", "--format", "json", "--source", id]).out) ?? [];
    check(`cli --source ${id} filters`, filtered.length > 0 && filtered.every((session) => session.sourceClient === id), JSON.stringify(countBySource(filtered)));
  }
  const repoFiltered = json(run(["export", "--format", "json", "--repo", "e2e-beta"]).out) ?? [];
  check("cli --repo filters", repoFiltered.length > 0 && repoFiltered.every((session) => session.repoName === "e2e-beta"), JSON.stringify(repoFiltered.map((s) => s.repoName)));
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const windowed = json(run(["export", "--format", "json", "--from", yesterday, "--to", new Date().toISOString().slice(0, 10)]).out) ?? [];
  check("cli --from/--to narrows the window", windowed.length > 0 && windowed.length < sessions.length, `${windowed.length} of ${sessions.length}`);
  const modelFiltered = json(run(["export", "--format", "json", "--model", "gemini-4-neon"]).out) ?? [];
  check("cli --model filters", modelFiltered.length > 0 && modelFiltered.every((session) => JSON.stringify(session).includes("gemini-4-neon")), modelFiltered.length);

  const doctor = run(["doctor"]);
  check("cli doctor exits 0", doctor.code === 0 && doctor.out.includes("data confidence"), doctor.err || doctor.out.slice(0, 300));
  for (const command of ["by-repo", "by-day", "by-hour", "by-model", "by-app"]) {
    const output = run([command]);
    check(`cli ${command} exits 0`, output.code === 0 && output.out.trim().length > 0, output.err);
  }
  check("cli unknown command exits 1", run(["definitely-not-a-command"]).code === 1);
  fs.writeFileSync(path.join(artifacts, "cli-doctor.txt"), doctor.out);

  // ---------- Live API ----------
  const port = await freePort();
  server = spawn(process.execPath, [cli], { env: { ...env, REPOSPEND_PORT: String(port), NODE_OPTIONS: `--require ${JSON.stringify(providerMock)}`, REPOSPEND_E2E_PROVIDER_LOG: providerLog }, cwd: home });
  const url = await serverUrl(server);
  check("serve prints a localhost URL", /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url), url);
  const api = async (pathName) => {
    const response = await globalThis.fetch(new URL(pathName, url));
    const text = await response.text();
    return { status: response.status, text, body: json(text) };
  };
  const health = await api("/api/health");
  check("api health reports package version", health.body?.version === version, health.text);
  const dashboard = await api("/api/dashboard");
  check("api dashboard returns sessions", dashboard.status === 200 && dashboard.body?.sessions?.length === sessions.length, `${dashboard.status} ${dashboard.body?.sessions?.length}`);
  check("api dashboard strips pricingRequests", !hasRequestData(dashboard.text));
  const agentTokens = dashboard.body.agentActivity.flatMap(agent=>agent.buckets).reduce((sum,bucket)=>sum+bucket.totalTokens,0);
  check("agent time buckets reconcile with dashboard",agentTokens===dashboard.body.summary.totalTokens);
  const filtered = await api("/api/dashboard?source=opencode");
  check("api source filter", filtered.body?.sessions?.length > 0 && filtered.body.sessions.every((session) => session.sourceClient === "opencode"), JSON.stringify(countBySource(filtered.body?.sessions ?? [])));
  const apiJson = await api("/api/export.json?repo=e2e-alpha");
  check("api export.json repo filter", apiJson.body?.length > 0 && apiJson.body.every((session) => session.repoName === "e2e-alpha") && !hasRequestData(apiJson.text), apiJson.text.slice(0, 200));
  const apiCsv = await api("/api/export.csv");
  check("api export.csv", apiCsv.status === 200 && apiCsv.text.split("\n").length > 1, apiCsv.status);
  const analysis = await api("/api/analysis");
  const a = analysis.body;
  check("api analysis returns current pricing", analysis.status === 200 && a?.pricingMode === "current" && a.totals?.sessionCount === sessions.length, `${analysis.status} ${a?.pricingMode} ${a?.totals?.sessionCount}`);
  check("api analysis strips pricingRequests", !hasRequestData(analysis.text));
  check("api analysis prices request-level usage", a?.granularity?.request?.sessions > 0 && a.totals.knownCostUsd > 0, JSON.stringify(a?.granularity));
  check("api analysis coverage rows", a?.coverage?.rows?.length > 0 && a.coverage.pricedTokenShare > 0, JSON.stringify(a?.coverage?.byStatus));
  check("api analysis cache reuse", a?.cache?.totals?.cachedInputTokens > 0 && a.cache.byModel.length > 0, JSON.stringify(a?.cache?.totals));
  check("api analysis flags unknown-duration cache writes", a?.cache?.totals?.unknownDurationWriteTokens > 0, a?.cache?.totals?.unknownDurationWriteTokens);
  check("api analysis weekly drivers see both weeks", a?.weekly?.current?.pricedRequests + a?.weekly?.current?.pricedAggregates > 0 && Object.keys(a.weekly.previous.coverage).length > 0 && a.weekly.byModel.length > 0, JSON.stringify({ current: a?.weekly?.current, previous: a?.weekly?.previous }));
  check("api analysis task costs", a?.tasks?.taskCount > 0 && a.tasks.top.length > 0, JSON.stringify(a?.tasks && { taskCount: a.tasks.taskCount, priced: a.tasks.pricedTaskCount }));
  const commitRow = a?.commits?.rows?.find((row) => row.subject === fixtures.commitSubject);
  check("api analysis matches spend to the local git commit", a?.commits?.status === "ok" && commitRow?.knownCostUsd > 0 && commitRow.repoName === "e2e-alpha", JSON.stringify(a?.commits && { ...a.commits, rows: a.commits.rows.map((row) => row.subject) }));
  check("api analysis keeps spend outside the commit window unmatched", a?.commits?.unmatchedCostUsd > 0 && a.commits.unmatchedRequests + a.commits.unmatchedAggregates > 0, a?.commits?.unmatchedCostUsd);
  const historical = (await api("/api/analysis?pricing=historical")).body;
  const argon = historical?.historical?.rows?.find((row) => row.model === "gemini-4-argon");
  check("api historical pricing reprices pre-December Argon at intro rates", historical?.pricingMode === "historical" && argon && argon.historicalCostUsd < argon.currentCostUsd, JSON.stringify(historical?.historical?.rows));
  check("api historical pricing is opt-in (current default differs)", historical?.totals?.knownCostUsd < a?.totals?.knownCostUsd, `${historical?.totals?.knownCostUsd} vs ${a?.totals?.knownCostUsd}`);
  const whatIf = (await api("/api/analysis?whatIf=gpt-6.3-astra&whatIfFrom=claude-sonnet-5-5")).body?.whatIf;
  check("api what-if lists target models", a?.whatIfModels?.includes("gpt-6.3-astra"), a?.whatIfModels?.slice(0, 20));
  check("api what-if replays actual requests with another model", whatIf?.targetModel === "gpt-6.3-astra" && whatIf.targetPriced && whatIf.comparableRequests > 0 && whatIf.replayedModels.includes("claude-sonnet-5-5") && Number.isFinite(whatIf.simulatedCostUsd) && whatIf.simulatedCostUsd !== whatIf.actualCostUsd, JSON.stringify(whatIf));
  const badWhatIf = await api("/api/analysis?whatIf=not-a-rate-card");
  check("api what-if rejects unknown rate cards", badWhatIf.status >= 400 || badWhatIf.body?.whatIf === undefined, `${badWhatIf.status} ${badWhatIf.text.slice(0, 120)}`);
  fs.writeFileSync(path.join(artifacts, "api-analysis.json"), JSON.stringify(a, null, 2));
  fs.writeFileSync(path.join(artifacts, "api-dashboard.json"), JSON.stringify({ ...dashboard.body, sessions: dashboard.body?.sessions?.length }, null, 2));

  // ---------- Browser (desktop + mobile) ----------
  await browserChecks(url);
} catch (error) {
  check("harness completed without crashing", false, error?.stack ?? error);
} finally {
  server?.kill();
  const after = snapshot();
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((file) => before.get(file) !== after.get(file));
  check("source data unchanged (no edits, no sidecars)", changed.length === 0, changed.join(", "));
  checkPackageContents();
  fs.writeFileSync(path.join(artifacts, "summary.json"), JSON.stringify({ version, sandbox: process.env.E2E_KEEP === "1" ? sandbox : undefined, results }, null, 2));
  if (process.env.E2E_KEEP !== "1") fs.rmSync(sandbox, { recursive: true, force: true });
  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Artifacts: ${artifacts}`);
  process.exitCode = failed.length ? 1 : 0;
}

async function browserChecks(url) {
  const { chromium } = await import("playwright");
  const origin = new URL(url).origin;
  const views = [
    { route: "overview", nav: "Overview", path: "/" },
    { route: "agents", nav: "Agents", path: "/agents" },
    { route: "repos", nav: "Repos / folders", path: "/repos" },
    { route: "models", nav: "Models", path: "/models" },
    { route: "sessions", nav: "Sessions", path: "/sessions" },
    { route: "cost-lab", nav: "Cost Lab", path: "/cost-lab" },
    { route: "agent-friction", nav: "Diagnostics", section: "Command failures", path: "/agent-friction" },
    { route: "insights", nav: "Diagnostics", section: "Data quality", path: "/insights" },
    { route: "capacity", nav: "Capacity", path: "/capacity" },
    { route: "efficiency", nav: "Efficiency", path: "/efficiency" },
    { route: "rtk", nav: "Diagnostics", section: "RTK", path: "/rtk" },
    { route: "settings", nav: "Settings", path: "/settings" },
  ];
  const viewports = {
    desktop: { viewport: { width: 1440, height: 900 } },
    mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  };
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [viewportName, options] of Object.entries(viewports)) {
      const context = await browser.newContext({ ...options, colorScheme: "dark", timezoneId: "UTC" });
      const external = [];
      const errors = [];
      // Local-first: the dashboard may only talk to its own localhost origin.
      await context.route("**/*", (route) => {
        const requestUrl = route.request().url();
        if (requestUrl.startsWith(origin) || requestUrl.startsWith("data:") || requestUrl.startsWith("blob:")) return route.continue();
        external.push(requestUrl);
        return route.abort();
      });
      const page = await context.newPage();
      const providerChecks = [];
      // Name the view on screen when a check starts: the address changes just after the page's first check.
      await page.exposeFunction("recordProviderCheck", (view) => { providerChecks.push(view); });
      await page.addInitScript(() => {
        const send = window.fetch;
        window.fetch = (url, init) => {
          if (init?.method === "POST" && String(url).includes("/api/capacity")) window.recordProviderCheck(document.querySelector("nav [aria-current=page]")?.textContent.trim() ?? "none");
          return send(url, init);
        };
      });
      page.setDefaultTimeout(20_000); // a missing control fails its step quickly instead of stalling the run
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (entry) => entry.type() === "error" && errors.push(entry.text()));
      // Recharts can restart its entrance animation after a navigation or resize.
      // Final SVG path geometry may be present before the clip reveals the marks.
      const settledCharts = async (requireMarks = false) => {
        let previous;
        let charts = [];
        for (let attempt = 0; attempt < 40; attempt += 1) {
          charts = await page.evaluate(() =>
            [...document.querySelectorAll(".recharts-wrapper")]
              .filter((chart) => chart.getClientRects().length)
              .map((chart) => {
                const bars = [...chart.querySelectorAll(".recharts-bar-rectangle path")];
                const lines = [...chart.querySelectorAll("path.recharts-line-curve, path.recharts-area-curve")];
                return {
                  title: chart.closest(".panel")?.querySelector("h2")?.textContent ?? "",
                  bars: bars.filter((bar) => bar.getBoundingClientRect().width > 0 && bar.getBoundingClientRect().height > 0).length,
                  // A Line draws in by growing the first stroke-dasharray value up to its full length.
                  lineLength: Math.round(lines.reduce((sum, line) => sum + (line.getAttribute("stroke-dasharray") ? parseFloat(line.getAttribute("stroke-dasharray")) : line.getTotalLength()), 0)),
                  shape: [...bars, ...lines].map((mark) => `${mark.getAttribute("d")}|${mark.getAttribute("stroke-dasharray") ?? ""}`).join(";"),
                };
              }),
          );
          const signature = JSON.stringify(charts);
          if (signature === previous && (!requireMarks || charts.every((chart) => chart.bars > 0 || chart.lineLength > 0))) return { settled: true, charts };
          previous = signature;
          await page.waitForTimeout(250);
        }
        return { settled: false, charts };
      };
      const shot = async (route) => {
        const { settled, charts } = await settledCharts();
        if (charts.length) check(`${viewportName} ${route} charts settle before capture`, settled, charts.map((chart) => chart.title).join(", "));
        await page.screenshot({ path: path.join(artifacts, `${route}-${viewportName}.png`), fullPage: true });
      };
      const ready = async () => {
        await page.waitForSelector(".app-shell");
        await page.waitForFunction(() => !document.body.innerText.includes("Loading local usage"), null, { timeout: 60_000 });
        await page.waitForLoadState("networkidle");
        await page.getByText("Reading local data…", { exact: true }).first().waitFor({ state: "hidden", timeout: 10000 });
      };
      const open = async (pathName) => {
        await page.goto(new URL(pathName, url).toString());
        await ready();
      };
      // One failing interaction records a FAIL and the run continues with the next step.
      const step = async (name, fn) => {
        try {
          await fn();
        } catch (error) {
          check(`${viewportName} ${name}`, false, error?.message?.split("\n")[0] ?? error);
        }
      };
      // Responsive layouts render some controls twice; always act on the visible copy.
      const visible = (locator) => locator.filter({ visible: true }).first();
      const noOverflow = async (route) => {
        const result = await page.evaluate(() => {
          const width = document.documentElement.clientWidth;
          const offenders = [...document.body.querySelectorAll("*")]
            .filter((element) => element.getBoundingClientRect().right > width + 1 && ![...element.children].some((child) => child.getBoundingClientRect().right > width + 1))
            .slice(0, 6)
            .map((element) => `${element.tagName.toLowerCase()}${element.className && typeof element.className === "string" ? `.${element.className.trim().split(/\s+/).join(".")}` : ""} right=${Math.round(element.getBoundingClientRect().right)} w=${Math.round(element.getBoundingClientRect().width)}`);
          return { overflow: document.documentElement.scrollWidth - width, offenders };
        });
        check(`${viewportName} ${route} has no horizontal overflow`, result.overflow <= 1, `${result.overflow}px; ${result.offenders.join(" | ")}`);
      };
      const text = async () => page.locator("body").innerText();

      await open("/?range=all");
      for (const view of views) {
        await step(`nav reaches ${view.route}`, async () => {
          const nav = page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: view.nav });
          if (!(await nav.filter({ visible: true }).count())) await visible(page.getByRole("button", { name: /menu|navigation|expand sidebar/i })).click({ timeout: 2_000 }).catch(() => {});
          await visible(nav).click({ timeout: 10_000 });
          if (view.section) await page.getByRole("navigation", {name:"Diagnostics"}).getByRole("button",{name:view.section}).click();
          await page.waitForURL((current) => current.pathname === view.path);
          await ready();
          check(`${viewportName} nav reaches ${view.route}`, true);
          await noOverflow(view.route);
          if (["repos","sessions","models"].includes(view.route)) {
            const width = await page.locator(".table-wrap tbody td:first-child").first().evaluate(td=>td.getBoundingClientRect().width);
            check(`${viewportName} ${view.route} name column remains readable`,width >= (viewportName==="desktop"?178:108),width);
          }
          if (["repos","models"].includes(view.route)) {
            const layout = await page.locator(`.table-wrap .${view.route === "repos" ? "repo" : "model"}-table`).first().evaluate((table) => ({
              extra: table.closest(".table-wrap").scrollWidth - table.closest(".table-wrap").clientWidth,
              row: getComputedStyle(table.querySelector("tbody tr")).display,
            }));
            if (viewportName === "desktop") check(`desktop ${view.route} table fits without horizontal scroll`, layout.extra <= 1, JSON.stringify(layout));
            else check(`mobile ${view.route} rows render as cards`, layout.row === "grid" && layout.extra <= 1, JSON.stringify(layout));
          }
          if (view.route === "repos") {
            const fits = await page.locator(".repo-table tbody td:first-child span").first().evaluate(label=>{
              const node = [...label.childNodes].find(child=>child.nodeType===Node.TEXT_NODE);
              if(!node)return false;
              const original=node.nodeValue;
              try {
                node.nodeValue="a_very_long_repository_with_unbroken_identifiers_0123456789".repeat(2);
                return label.scrollWidth<=label.closest("td").clientWidth+1;
              } finally {node.nodeValue=original;}
            });
            check(`${viewportName} long repository name fits`,fits);
          }
          if(view.route==="models"){
            const choices=page.locator(".comparison-chips button");
            await choices.nth(0).click();
            await choices.nth(1).click();
            check(`${viewportName} two models side by side`,await page.locator(".mix-grid article").count()===2);
            await noOverflow("model-comparison");
          }
          if (view.route === "agents") {
            await page.getByRole("group",{name:"Agent ranking"}).getByText("API equivalent").click();
            check(`${viewportName} rank by cost`,(await page.locator(".agent-labels").textContent()).includes("API equivalent · share"));
            const agents = page.locator("button.agent-line");
            check(`${viewportName} agent comparison`, await agents.count() >= 3);
            check(`${viewportName} agent rankings expose metric labels`, await page.getByRole("button", { name: /API equivalent.*Sessions.*Cache reads.*Tokens/i }).count() >= 3);
            await agents.nth(1).click();
            check(`${viewportName} selected agent profile`, await agents.nth(1).getAttribute("aria-pressed") === "true" && await page.locator(".agent-lists button").count()>0);
            await page.getByRole("button",{name:"Search and saved views"}).click();
            await page.getByLabel("Search current results").fill("e2e");
            check(`${viewportName} search matches current data`, await page.locator(".found button").count()>0);
            await shot("search");
            await page.keyboard.press("Escape");
          }
          if (view.route === "capacity") {
            await page.getByRole("button", { name: "Refresh provider usage" }).waitFor({ state: "visible", timeout: 10_000 });
            const claude = page.locator(".quota-provider", { has: page.getByRole("heading", { name: "Claude Code" }) });
            const agy = page.locator(".quota-provider", { has: page.getByRole("heading", { name: "Antigravity" }) });
            check(`${viewportName} opening the dashboard checks fake providers`, providerChecks[0] === "Overview" &&
              fs.readFileSync(providerLog, "utf8").includes("-p /usage") &&
              await claude.getByText("No account reading").count() === 0 && await agy.getByText("No account reading").count() === 0,
              providerChecks.join(","));
            const codex = page.locator(".quota-provider", { has: page.getByRole("heading", { name: "Codex" }) });
            const calls = fs.readFileSync(providerLog, "utf8");
            const rpc = [...new Set(calls.split("\n").filter((line) => line.startsWith("codex rpc ")))].sort().join(",");
            check(`${viewportName} capacity reads Codex limits from the app server only`,
              rpc === "codex rpc account/rateLimits/read,codex rpc initialize,codex rpc initialized" && !calls.includes("UNEXPECTED") &&
              await codex.getByText("Source · Codex app server").count() === 1 &&
              await codex.getByText("70% left").count() === 1 &&
              await codex.getByText("Not reported for this account").count() === 1, rpc);
            check(`${viewportName} capacity hides local scan refresh`, await page.getByRole("button", { name: "Refresh local scan" }).filter({ visible: true }).count() === 0);
            const usage = page.locator(".quota-provider a.usage-link");
            const links = await usage.evaluateAll(nodes => nodes.map(a => [a.href, a.target, a.rel]));
            check(`${viewportName} official usage links`, links.length === 3 &&
              links[0][0] === "https://chatgpt.com/settings/usage?tab=overview" &&
              links[1][0] === "https://claude.ai/settings/usage" &&
              links.every(([href, target, rel]) => href.startsWith("https://") && target === "_blank" && rel.includes("noreferrer")));
            check(`${viewportName} no sidebar links and only detected Copilot`,
              await page.locator(".sidebar a").count() === 0 &&
              await page.locator("nav[aria-label='Other provider accounts'] a").count() === 1 &&
              await page.getByRole("link", { name: /Copilot billing/ }).isVisible());
          }
          if (view.route === "settings") {
            await page.getByRole("tab", { name: "About" }).click();
            check(`${viewportName} project links in About`, await page.locator('.settings-panel a[href="https://github.com/mehmetdemircs/RepoSpend"], .settings-panel a[href="https://www.npmjs.com/package/repospend"]').count() === 2);
            await noOverflow("about");
            await shot("about");
            await page.getByRole("tab",{name:"Subscriptions"}).click();
            const choice = page.getByRole("combobox", { name: "Check a usage option" });
            for (const route of ["api","boost","reset","overage"]) {
              await choice.selectOption(route);
              check(`${viewportName} excludes ${route}`, (await text()).includes("Excluded by policy"));
            }
            await choice.selectOption("included");
            await page.getByRole("tab",{name:"Pricing"}).click();
          }
          if (view.route === "efficiency") await page.getByText("Model and effort",{exact:true}).waitFor();
          if (view.route === "efficiency") check(`${viewportName} efficiency renders`, (await text()).includes("Model and effort"));
          if (view.route === "rtk") {
            await page.getByText("No RTK history yet").waitFor();
            check(`${viewportName} RTK empty state offers a refresh button`, await page.getByRole("button", { name: "Refresh RTK history" }).isVisible());
            check(`${viewportName} missing RTK has a fallback`, true);
          }
          if (view.route === "overview") {
            const more = page.getByText("Compare models and repositories", {exact:true});
            check(`${viewportName} timeline plus two interactive rankings visible by default`, await page.locator(".recharts-wrapper:visible").count()===1 && await page.locator(".rank-grid .rank-panel:visible").count()===2 && await page.locator(".rank-grid .rank-row:visible").count()>=2);
            const filters = page.getByRole("button",{ name:"Filters",exact:true });
            await filters.click();
            check(`${viewportName} filters expand`,await page.locator("#more-filters").isVisible());
            await filters.click();
            await page.getByRole("button",{name:"Split by agent"}).click();
            await page.locator(".timeline-chart-panel .recharts-bar-rectangle path").first().waitFor();
            check(`${viewportName} agent bars render`, await page.locator(".timeline-chart-panel .recharts-bar").count()>=3);
            await shot("by-agent");
            await page.getByRole("button",{name:"Show total"}).click();
            await more.click();
            await page.waitForTimeout(4000);
            const { settled, charts } = await settledCharts(true);
            const marks = charts.map(({ title, bars, lineLength }) => `${title}: bars=${bars} line=${lineLength}`).join(" | ");
            check(`${viewportName} overview shows timeline, model and repo charts`, charts.length === 3, marks);
            check(`${viewportName} overview timeline plots a visible line or bars`, charts[0]?.lineLength > 0 || charts[0]?.bars > 0, marks);
            check(`${viewportName} overview model and repo charts plot visible bars`, charts.length === 3 && charts.slice(1).every((chart) => chart.bars > 0), marks);
            check(`${viewportName} overview charts finish drawing`, settled, marks);
            await more.click();
            await page.evaluate(() => window.scrollTo(0, 0));
            const collapsed = await settledCharts(true);
            check(`${viewportName} collapsed timeline remains drawn`, collapsed.settled && collapsed.charts[0]?.lineLength > 0);
          }
          if (view.route === "efficiency") {
            const tables = await page.locator(".report-grid").evaluateAll(nodes => nodes.map(node => node.scrollWidth - node.clientWidth));
            check(`${viewportName} diagnostic columns fit`, tables.length > 0 && tables.every(extra => extra <= 1));
          }
          await shot(view.route);
        });
      }

      await step("chart keyboard drilldown", async()=>{
        await open("/models?range=all");
        const first=page.locator(".model-share-row").first();
        await first.focus();
        await first.press("Enter");
        await page.waitForURL(current=>current.searchParams.has("model"));
        await ready();
        // The address changes before the filtered report arrives.
        await page.locator(".model-share-row").nth(1).waitFor({state:"detached"}).catch(()=>{});
        check(`${viewportName} chart keyboard filters models`,await page.locator(".model-share-row").count()===1);
      });

      await step("saved views and agent links", async () => {
        await open("/agents?range=all");
        await page.getByRole("button",{name:"Search and saved views"}).click();
        await page.getByLabel("Name this view").fill("My agents");
        await page.getByRole("button",{name:"Save",exact:true}).click();
        await page.getByRole("dialog").getByText("My agents",{exact:true}).waitFor();
        await page.keyboard.press("Escape");
        await page.locator(".agent-panel .agent-head").last().getByRole("button",{name:/sessions/i}).click();
        await ready();
        check(`${viewportName} agent filters sessions`, new URL(page.url()).searchParams.has("source") && new URL(page.url()).pathname==="/sessions");
        await page.getByRole("button",{name:"Search and saved views"}).click();
        await page.getByRole("button",{name:"My agents",exact:true}).click();
        await ready();
        check(`${viewportName} saved view restores filters`,new URL(page.url()).pathname==="/agents"&&!new URL(page.url()).searchParams.has("source"));
        await open("/?range=last7");
        const compare=page.getByRole("button",{name:"Compare with previous period"});
        if(await compare.count()){
          await compare.click();
          await page.getByText(/vs previous period|No earlier records/).first().waitFor();
          check(`${viewportName} comparison returns`,true);
          await shot("period");
        } else check(`${viewportName} comparison renders`,false);
      });

      await step("inactive filter stays scoped", async () => {
        await open("/?range=last7&source=cursor");
        await page.getByRole("button",{name:"Compare with previous period"}).waitFor();
        check(`${viewportName} empty window preserves client and comparison`,new URL(page.url()).searchParams.get("source")==="cursor" && await page.locator(".agent-line").count()===0);
      });
      await step("recover a filter with no matches", async () => {
        await open("/?range=all&model=missing-fixture-model");
        await page.getByRole("button", {name:"Clear filters and show all dates"}).click({timeout:5000});
        await page.getByRole("button", {name:/Weekly report/}).waitFor({timeout:5000});
        check(`${viewportName} recovers hidden history`,!new URL(page.url()).searchParams.has("model"));
      });
      await step("Claude refresh timeout", async () => {
        let calls = 0;
        await page.route("**/api/capacity", route => route.fulfill({
          json: { windows: [], failed: ["Claude Code"], claudeFailure: (route.request().method() === "POST" ? ++calls : calls) <= 1 ? "timeout" : "environment", unavailable: ["Claude Code"] },
        }));
        try {
          await open("/capacity");
          await page.getByText("Claude timed out. Retry the refresh.").waitFor({ state: "visible" });
          check(`${viewportName} identifies a Claude timeout without blaming sign-in`, await page.getByText(/check CLI sign-in/i).count() === 0);
          await shot("capacity-timeout");
          await page.getByRole("button", { name: "Refresh provider usage" }).click();
          await page.getByText(/Claude API credentials or a custom endpoint/).waitFor({ state: "visible" });
          check(`${viewportName} replaces timeout with Claude environment guidance`, await page.getByText(/Claude timed out/).count() === 0);
          await shot("capacity-environment");
        } finally {
          await page.unroute("**/api/capacity");
        }
      });
      await step("capacity shows status and retry when the first check fails", async () => {
        let calls = 0;
        let release;
        const held = new Promise((resolve) => { release = resolve; });
        await page.route("**/api/capacity", async (route) => {
          if (route.request().method() === "POST") calls += 1;
          else return route.fulfill({ json: { windows: [], failed: [], unavailable: [] } });
          if (calls === 1) { await held; return route.fulfill({ contentType: "application/json", body: "unreadable" }); } // fails parsing without a console error
          return route.fulfill({ json: { windows: [], failed: [], unavailable: [] } });
        });
        try {
          await page.goto(new URL("/capacity", url).toString());
          await page.getByRole("heading", { name: "Checking provider readings…" }).waitFor();
          check(`${viewportName} first check shows provider disclosure immediately`, await page.getByText(/RepoSpend checks your subscription limits when the dashboard opens, every minute while it.s open on any page/).isVisible() &&
            await page.getByText(/Your signed-in tools may contact their providers\. No AI responses are requested\./).isVisible() &&
            await page.getByText("Reading local data…").count() === 0);
          await shot("capacity-checking");
          release();
          await page.getByText("Refresh failed. Use Refresh provider usage to retry.").waitFor();
          await shot("capacity-first-failure");
          await page.getByRole("button", { name: "Refresh provider usage" }).click();
          await page.getByText(/Refresh failed/).waitFor({ state: "hidden" });
          check(`${viewportName} manual retry after first failure`, calls === 2, calls);
        } finally {
          release();
          await page.unroute("**/api/capacity");
        }
      });
      await step("capacity shows each provider as it answers", async () => {
        const reading = (provider, remaining) => ({ provider, pool: "account", window: "Weekly", remaining, observed: Date.now(), reset: Date.now() + 86_400_000 });
        const report = (...windows) => ({ copilotDetected: false, cursorEnabled: false, failed: [], unavailable: [], windows });
        let checking = false;
        let release;
        const held = new Promise((resolve) => { release = resolve; });
        await page.route("**/api/capacity", async (route) => {
          if (route.request().method() !== "POST") return route.fulfill({ json: checking ? report(reading("Codex", 61)) : report() });
          checking = true;
          await held;
          return route.fulfill({ json: report(reading("Codex", 61), reading("Claude Code", 42)) });
        });
        try {
          await page.goto(new URL("/capacity", url).toString());
          const headline = page.locator(".capacity-banner h2");
          await headline.filter({ hasText: "61% left" }).waitFor({ timeout: 10_000 });
          check(`${viewportName} shows a fast provider while a slow one is still being checked`, await page.getByText("Last check finished").count() === 0);
          release();
          await page.getByRole("button", { name: "Refresh provider usage" }).waitFor();
          await page.waitForTimeout(1_800);
          check(`${viewportName} the finished check replaces the partial readings`, (await headline.innerText()).includes("42% left"), await headline.innerText());
        } finally {
          release();
          await page.unroute("**/api/capacity");
        }
      });
      await step("capacity can be refreshed during an automatic check", async () => {
        const report = { copilotDetected: false, cursorEnabled: false, failed: [], unavailable: [], windows: [] };
        const held = [];
        await page.route("**/api/capacity", async (route) => {
          if (route.request().method() === "POST") await new Promise((resolve) => held.push(resolve));
          return route.fulfill({ json: report });
        });
        try {
          await page.goto(new URL("/capacity", url).toString());
          await page.getByRole("heading", { name: "Checking provider readings…" }).waitFor();
          const refresh = page.getByRole("button", { name: "Refresh provider usage" });
          check(`${viewportName} offers a refresh during an automatic check`, await refresh.isEnabled() && held.length === 1, held.length);
          await page.getByText("How fresh are these readings?").click();
          check(`${viewportName} explains the refresh during an automatic check`, await page.getByText(/You can also refresh at any time, including during an automatic check\./).isVisible());
          await refresh.click();
          await page.getByRole("button", { name: "Checking…" }).waitFor();
          check(`${viewportName} a manual refresh starts at once and cannot be started twice`, held.length === 2 && await page.getByRole("button", { name: "Checking…" }).isDisabled(), held.length);
          await shot("capacity-manual-refresh");
          held.forEach((resolve) => resolve());
          await refresh.waitFor();
        } finally {
          held.forEach((resolve) => resolve());
          await page.unroute("**/api/capacity");
        }
      });
      await step("capacity checks every minute on every page", async () => {
        const timed = await context.newPage();
        let calls = 0;
        await timed.route("**/api/capacity", route => {
          if (route.request().method() === "POST") calls += 1;
          return route.fulfill({ json: { windows: [], failed: [], unavailable: [] } });
        });
        const settle = async (expected) => {
          for (let i = 0; i < 50 && calls < expected; i += 1) await timed.waitForTimeout(100);
          await timed.waitForTimeout(300);
          return calls;
        };
        const go = async (target) => {
          await timed.evaluate((next) => { history.pushState(null, "", next); window.dispatchEvent(new PopStateEvent("popstate")); }, target);
          await timed.waitForURL((current) => current.pathname === target);
        };
        try {
          await timed.clock.install();
          await timed.goto(new URL("/", url).toString());
          await timed.waitForSelector(".app-shell");
          check(`${viewportName} overview checks capacity once on open`, await settle(1) === 1, calls);
          await timed.clock.runFor(59_000);
          check(`${viewportName} capacity waits a minute between checks`, await settle(1) === 1, calls);
          await go("/settings");
          await timed.clock.runFor(1_000);
          check(`${viewportName} capacity checks again after a minute on another page`, await settle(2) === 2, calls);
          await go("/capacity");
          await timed.getByRole("button", { name: "Refresh provider usage" }).waitFor();
          check(`${viewportName} opening capacity adds no extra check`, await settle(2) === 2, calls);
          await timed.getByRole("button", { name: "Refresh provider usage" }).click();
          check(`${viewportName} manual capacity refresh has no cooldown`, await settle(3) === 3, calls);
          await go("/models");
          await timed.clock.runFor(60_000);
          check(`${viewportName} capacity keeps checking after leaving its page`, await settle(4) === 4, calls);
        } finally {
          await timed.close();
        }
      });
      await preparedReportChecks({ browser, options, origin, viewportName, step });
      await step("optional provider accounts", async () => {
        let detected = true;
        await page.route("**/api/capacity", route => route.fulfill({
          json: { windows: [], failed: [], unavailable: [], copilotDetected: detected, cursorEnabled: detected },
        }));
        try {
          await open("/capacity");
          const accounts = page.getByRole("navigation", { name: "Other provider accounts" });
          await accounts.waitFor({ state: "visible" });
          check(`${viewportName} detected accounts link to billing and usage`,
            await accounts.getByRole("link", { name: /Copilot billing/ }).getAttribute("href") === "https://github.com/settings/billing" &&
            await accounts.getByRole("link", { name: /Cursor usage/ }).getAttribute("href") === "https://cursor.com/dashboard/usage");
          detected = false;
          await open("/capacity");
          await page.getByRole("link", { name: /Codex usage/ }).waitFor();
          check(`${viewportName} hides undetected accounts`, await accounts.count() === 0);
        } finally {
          await page.unroute("**/api/capacity");
        }
      });

      let repoBody = "";
      await step("repo detail opens from repos list", async () => {
        await open("/repos?range=all");
        repoBody = await text();
        check(`${viewportName} repos view lists fixture repos`, fixtures.repoNames.every((name) => repoBody.includes(name)), repoBody.slice(0, 300));
        // Act on the repo name cell like a user: the row centre can be a value popover trigger, which intentionally keeps the tap.
        const repoName = visible(page.locator(".clickable-row", { hasText: "e2e-beta" })).locator("td").first();
        await (viewportName === "mobile" ? repoName.tap() : repoName.click());
        await page.waitForURL(/\/repos\/.+/);
        await ready();
        check(`${viewportName} repo detail shows the opened repo`, (await text()).includes("e2e-beta"));
        await noOverflow("repo-detail");
        await shot("repo-detail");
        const repoPath = new URL(page.url()).pathname;
        await page.getByRole("button",{name:"Back to repos / folders"}).click();
        await page.waitForURL(current=>current.pathname==="/repos"&&!current.searchParams.has("repo"));
        await ready();
        check(`${viewportName} returning to repos removes detail scope`,!new URL(page.url()).searchParams.has("repo") && await page.locator(".repo-table tbody tr").count()>1);
        await open(repoPath + "?range=custom&from=2001-01-01&to=2001-01-02");
        const empty = "No matching activity for this repo";
        check(`${viewportName} quiet dates retain repo`, new URL(page.url()).pathname === repoPath && (await text()).includes(empty));
        await visible(page.locator('select[aria-label="Date range"]')).selectOption("all");
        await ready();
        await page.getByText(empty,{exact:false}).waitFor({state:"hidden",timeout:15000});
        const restored = await text();
        check(`${viewportName} widening dates restores repo`, new URL(page.url()).pathname === repoPath && restored.includes("e2e-beta") && !restored.includes(empty));
      });

      await step("repo list pagination on slow return", async()=>{
        let returning=false;
        await page.route("**/api/dashboard**", async route=>{
          // Keep the historical fixture visible while the UI uses rolling 24h URLs.
          const fixtureUrl=new URL(route.request().url());
          fixtureUrl.searchParams.delete("from");
          fixtureUrl.searchParams.delete("to");
          const response=await route.fetch({url:fixtureUrl.toString()});
          const json=await response.json();
          if(!new URL(route.request().url()).searchParams.has("repo")){
            const extra=Array.from({length:25},(_,i)=>({...json.repos[0],id:"fake-"+i,label:"fake-"+i,estimatedCostUsd:1000+i}));
            json.repos=[...extra,...json.repos];
            if(returning)await page.waitForTimeout(450);
          }
          await route.fulfill({response,json});
        });
        try {
          await open("/repos?range=last24");
          await page.getByRole("button",{name:"Next",exact:true}).click();
          await page.locator(".repo-table tr",{hasText:"e2e-beta"}).locator("td").first().click();
          await page.waitForURL(/\/repos\/.+/);
          await ready();
          returning=true;
          const response=page.waitForResponse(r=>r.url().includes("/api/dashboard")&&!new URL(r.url()).searchParams.has("repo"));
          if(viewportName==="desktop"){
            await page.getByRole("navigation",{name:"Primary"}).getByRole("button",{name:"Repos / folders",exact:true}).click();
          }else{
            await page.getByRole("button",{name:"Back to repos / folders"}).click();
          }
          await response;
          await ready();
          check(`${viewportName} delayed list stays on page two`,!new URL(page.url()).searchParams.has("repo") && (await text()).includes("Page 2 / 2"));
          await page.locator(".repo-table tr",{hasText:"e2e-beta"}).locator("td").first().click();
          await page.waitForURL(/\/repos\/.+/);
          await ready();
          await page.getByRole("tab",{name:"Sessions",exact:true}).click();
          await page.locator(".repo-detail-page .sessions-table tbody td").first().click();
          await page.waitForURL(/\/sessions\/.+/);
          await page.goBack();
          await page.waitForURL(/\/repos\/.+/);
          await ready();
          const restored=page.waitForResponse(r=>r.url().includes("/api/dashboard")&&!new URL(r.url()).searchParams.has("repo"));
          await page.goBack();
          await restored;
          await page.getByText("Updating local usage…",{exact:false}).waitFor({state:"hidden"});
          await ready();
          check(`${viewportName} nested browser Back restores rolling list page`,new URL(page.url()).searchParams.get("range")==="last24" && (await text()).includes("Page 2 / 2"));
        } finally {await page.unrouteAll({behavior:"wait"})}
      });

      await step("zero pricing coverage",async()=>{
        await page.route("**/api/dashboard**",async route=>{
          const response=await route.fetch();
          const json=await response.json();
          for(const row of [...json.models,...json.repos,json.summary])delete row.estimatedCostUsd;
          await route.fulfill({response,json});
        });
        try{
          for(const view of ["models","repos"]){
            await open("/"+view+"?range=all");
            const stats=await page.locator(".page-summary-panel").first().innerText();
            check(`${viewportName} ${view} has no false cost leader`,stats.includes("None")&&stats.includes("—"),stats.slice(0,180));
          }
        }finally{await page.unrouteAll({behavior:"wait"})}
      });

      await step("missing and partial costs stay distinct from zero", async () => {
        // Mark one bucket fully unpriced and one partially priced, the way the server reports them.
        const mark = (groups = []) => {
          const active = groups.filter((group) => group.sessionCount > 0);
          if (active[0]) { delete active[0].estimatedCostUsd; active[0].unknownCostSessions = active[0].sessionCount; active[0].knownCostSessions = 0; }
          if (active[1]) { active[1].unknownCostSessions = Math.max(1, active[1].unknownCostSessions); active[1].knownCostSessions = Math.max(1, active[1].knownCostSessions); active[1].estimatedCostUsd ??= 0.01; }
        };
        await page.route("**/api/dashboard**", async (route) => {
          const response = await route.fetch();
          const json = await response.json();
          mark(json.days); mark(json.hours);
          for (const repo of json.repos) {
            mark(repo.days);
            // A priced day 45 days earlier stretches the repo axis past 31 days.
            const first = repo.days?.find((day) => /^\d{4}-\d{2}-\d{2}$/.test(day.id));
            if (first) {
              const early = new Date(`${first.id}T00:00:00Z`); early.setUTCDate(early.getUTCDate() - 45);
              const id = early.toISOString().slice(0, 10);
              repo.days.unshift({ ...first, id, label: id, estimatedCostUsd: 0.05, knownCostSessions: 1, unknownCostSessions: 0, sessionCount: 1 });
            }
          }
          await route.fulfill({ response, json });
        });
        try {
          await open("/?range=all&metric=estimatedCostUsd");
          const note = await page.locator(".timeline-coverage-note").innerText();
          check(`${viewportName} overview labels unpriced gaps and partial buckets`, /shown as gaps/.test(note) && /(includes|include) unpriced usage/.test(note) && !/\b1 (day|hour) include\b/.test(note) && /not \$0/.test(note), note);
          check(`${viewportName} overview average uses priced buckets only`, (await page.locator(".timeline-context-row").innerText()).includes("AVERAGE PER PRICED") || (await page.locator(".timeline-context-row").innerText()).toLowerCase().includes("average per priced"));
          // Hover across the chart: unpriced buckets must say "Not priced" and partial ones must say so.
          const hoverTexts = async (surface) => {
            await surface.scrollIntoViewIfNeeded();
            const box = await surface.boundingBox();
            const seen = new Set();
            for (let i = 0; i <= 160; i += 1) {
              await page.mouse.move(box.x + box.width * i / 160, box.y + box.height / 3);
              await page.waitForTimeout(25); // Recharts updates the tooltip on the next frame
              const tip = page.locator(".timeline-tooltip");
              if (await tip.count()) seen.add(await tip.first().innerText());
            }
            return [...seen];
          };
          const overviewTips = await hoverTexts(page.locator(".timeline-chart-panel .recharts-surface").first());
          check(`${viewportName} overview tooltip says Not priced on an unpriced gap`, overviewTips.some((tip) => tip.includes("Not priced")), overviewTips.join(" | ").replace(/\s+/g, " "));
          check(`${viewportName} overview tooltip flags a partially priced bucket`, overviewTips.some((tip) => /partial, \d+ unpriced session/.test(tip)), overviewTips.join(" | ").replace(/\s+/g, " "));
          await shot("overview-partial-cost");
          await open("/repos?range=all");
          await visible(page.locator(".repo-table .clickable-row")).locator("td").first().click();
          await ready();
          const repoNote = await page.locator(".chart-coverage-note").innerText();
          check(`${viewportName} repo cost timeline shows gaps for unpriced days`, /unpriced day/.test(repoNote) && /not \$0/.test(repoNote), repoNote);
          const repoChart = page.locator(".chart-panel", { has: page.getByRole("heading", { name: "Estimated API-equivalent cost over time" }) });
          check(`${viewportName} long repo range with gaps keeps point markers`, await repoChart.locator(".recharts-line-dots circle").count() > 31);
          const repoTips = await hoverTexts(repoChart.locator(".recharts-surface"));
          check(`${viewportName} repo tooltip says Not priced on an unpriced gap`, repoTips.some((tip) => tip.includes("Not priced")), repoTips.join(" | ").replace(/\s+/g, " "));
        } finally { await page.unrouteAll({ behavior: "wait" }); }
      });

      // The card hides its overflow, so the page overflow check cannot see a cut-off badge.
      await step("service tier badge stays inside its card", async () => {
        await page.route("**/api/dashboard**", async (route) => {
          const response = await route.fetch();
          const json = await response.json();
          for (const source of json.sourceStats) source.serviceTier = source.sourceId === "claude" ? "standard" : undefined;
          await route.fulfill({ response, json });
        });
        const original = page.viewportSize();
        try {
          await open("/?range=all");
          for (const width of viewportName === "mobile" ? [320, 390] : [original.width]) {
            await page.setViewportSize({ ...original, width });
            const box = await page.locator(".kpi-detail-stack .status-badge", { hasText: "Claude Standard observed" }).evaluate((badge) => {
              const card = badge.closest(".kpi-card"), text = document.createRange();
              text.selectNodeContents(badge);
              return { text: text.getBoundingClientRect().right, badge: badge.getBoundingClientRect().right, card: card.getBoundingClientRect().right - parseFloat(getComputedStyle(card).paddingRight) };
            });
            check(`${viewportName} service tier badge stays inside its card at ${width}px`, box.text <= box.badge && box.badge <= box.card + 0.5, JSON.stringify(box));
          }
        } finally {
          await page.setViewportSize(original);
          await page.unrouteAll({ behavior: "wait" });
        }
      });

      await step("cost popover keyboard stays inside its row", async () => {
        await open("/repos?range=all");
        check(`${viewportName} repo rows nest no interactive controls`, await page.locator(".repo-table tr[role=button], .repo-table tr[tabindex]").count() === 0);
        const trigger = visible(page.locator(".repo-table tbody .metric-popover-trigger-wrap"));
        await trigger.focus();
        await page.keyboard.press("Enter");
        await page.locator(".metric-popover[role=dialog]").waitFor();
        check(`${viewportName} Enter on a cost value opens its breakdown without opening the repo`, new URL(page.url()).pathname === "/repos" && await trigger.getAttribute("aria-expanded") === "true");
        await page.keyboard.press("Escape");
        await visible(page.locator(".repo-table tbody .row-link-button")).focus();
        await page.keyboard.press("Enter");
        await page.waitForURL(/\/repos\/.+/);
        check(`${viewportName} Enter on a repo name opens repo detail`, true);
      });

      await step("failed capacity refresh keeps the previous headline", async () => {
        let failNext = false;
        const reading = { copilotDetected: false, cursorEnabled: false, failed: [], unavailable: [], windows: [{ provider: "Claude Code", pool: "account", window: "Weekly", remaining: 42, observed: Date.now(), reset: Date.now() + 86_400_000 }] };
        await page.route("**/api/capacity", (route) => failNext && route.request().method() === "POST"
          ? route.fulfill({ contentType: "application/json", body: "unreadable" }) // fails parsing without a console error
          : route.fulfill({ json: reading }));
        try {
          await open("/capacity");
          const headline = page.locator(".capacity-banner h2");
          await headline.filter({ hasText: "42% left" }).waitFor();
          failNext = true;
          await page.getByRole("button", { name: "Refresh provider usage" }).click();
          await page.getByText("Refresh failed. Showing previous observations.").waitFor();
          check(`${viewportName} failed refresh keeps the previous tightest allowance`, (await headline.innerText()).includes("Claude Code weekly · 42% left") && await page.locator(".capacity-banner-detail").innerText() === "Previous reading · refresh failed", await headline.innerText());
          await shot("capacity-failed-previous");
        } finally { await page.unroute("**/api/capacity"); }
      });

      if (viewportName === "desktop") await step("sessions layout follows window resizes", async () => {
        await open("/sessions?range=all");
        const more = page.getByRole("button", { name: "More metrics" });
        try {
          check("desktop sessions start with every metric", await more.count() === 0 && await page.locator("#session-summary-stats .mini-stat").count() === 6);
          await page.setViewportSize({ width: 390, height: 844 });
          await more.waitFor();
          check("narrowing to a phone collapses secondary metrics", await page.locator("#session-summary-stats .mini-stat").count() === 3);
        } finally {
          await page.setViewportSize(viewports.desktop.viewport);
        }
        await more.waitFor({ state: "detached" });
        check("widening back restores desktop metrics", await page.locator("#session-summary-stats .mini-stat").count() === 6);
      });

      await step("unsaved pricing survives refresh, navigation and a failed save", async () => {
        const pricingTab = async () => { await page.getByRole("tab", { name: "Pricing" }).click(); await page.locator(".pricing-table .price-input").first().waitFor(); };
        const navTo = async (name) => {
          const nav = page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name, exact: true });
          if (!(await nav.filter({ visible: true }).count())) await visible(page.getByRole("button", { name: /menu|navigation|expand sidebar/i })).click({ timeout: 2_000 }).catch(() => {});
          await visible(nav).click();
          await ready();
        };
        const unloadPrompts = [];
        const onDialog = (dialog) => { unloadPrompts.push(dialog.type()); return dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss(); };
        page.on("dialog", onDialog);
        try {
          await open("/settings");
          await pricingTab();
          const input = page.locator(".pricing-table .price-input").first();
          const original = await input.inputValue();
          const status = page.locator(".pricing-save-status");
          if (viewportName === "mobile") {
            const cramped = await page.locator(".pricing-cards tbody tr:not(.pricing-extra-row) td[data-label]").evaluateAll((cells) => cells.slice(0, 12).filter((td) => td.scrollWidth > td.clientWidth + 1).map((td) => td.dataset.label));
            check("mobile pricing card labels fit their cells", cramped.length === 0, cramped.join(","));
          }
          check(`${viewportName} save is disabled until something changes`, await page.getByRole("button", { name: "Save pricing" }).isDisabled());
          await input.fill("123.45");
          check(`${viewportName} unsaved pricing is announced next to Save`, (await status.innerText()).includes("Unsaved changes to 1 model"), await status.innerText());
          check(`${viewportName} save bar stays in view`, await page.locator(".pricing-save-bar").evaluate((bar) => { const r = bar.getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.top >= 0; }));
          await visible(page.getByRole("button", { name: "Refresh local scan" })).click();
          await ready();
          await pricingTab();
          check(`${viewportName} unsaved pricing survives a dashboard refresh`, await input.inputValue() === "123.45");
          await navTo("Overview");
          await navTo("Settings");
          await pricingTab();
          check(`${viewportName} unsaved pricing survives in-app navigation`, await input.inputValue() === "123.45");
          await page.route("**/api/settings/pricing", (route) => route.request().method() === "PUT" ? route.fulfill({ status: 500, body: "disk full" }) : route.continue());
          const errorsBefore = errors.length;
          try {
            await page.getByRole("button", { name: "Save pricing" }).click();
            await page.getByRole("alert").filter({ hasText: "Pricing was not saved" }).waitFor();
            check(`${viewportName} failed save keeps the draft and says so beside Save`, await input.inputValue() === "123.45" && !(await page.getByRole("button", { name: "Save pricing" }).isDisabled()));
            await shot("settings-save-failed");
            await input.fill(original);
            check(`${viewportName} reverting edits clears a stale save error`, await page.getByRole("alert").filter({ hasText: "Pricing was not saved" }).count() === 0 && (await status.innerText()) === "All rates are saved.", await status.innerText());
            await input.fill("123.45");
            check(`${viewportName} a new edit after reverting shows unsaved changes, not the old error`, await page.getByRole("alert").filter({ hasText: "Pricing was not saved" }).count() === 0 && (await status.innerText()).startsWith("Unsaved changes to 1 model"), await status.innerText());
          } finally {
            await page.unroute("**/api/settings/pricing");
            // The browser logs the simulated 500; only that expected entry is dropped from the error check.
            for (let i = errors.length - 1; i >= errorsBefore; i -= 1) if (/status of 500/.test(errors[i])) errors.splice(i, 1);
          }
          // A browser reload asks before discarding the draft (accepted here, so the draft is gone afterwards).
          await page.reload();
          await ready();
          check(`${viewportName} reload with unsaved pricing asks first`, unloadPrompts.includes("beforeunload"), unloadPrompts.join(","));
          await pricingTab();
          await input.fill("123.45");
          // Success path: answer the PUT with the current table so the disposable HOME keeps bundled rates.
          await page.route("**/api/settings/pricing", async (route) => {
            if (route.request().method() !== "PUT") return route.continue();
            const dashboard = await (await route.fetch({ url: new URL("/api/dashboard?range=all", url).toString(), method: "GET", headers: { "X-RepoSpend-Mode": "local" } })).json();
            await route.fulfill({ json: dashboard.pricing });
          });
          try {
            await page.getByRole("button", { name: "Save pricing" }).click();
            await page.getByText(/^Saved to /).waitFor();
            await ready();
            await pricingTab();
            check(`${viewportName} successful save clears the draft`, await input.inputValue() === original && await page.getByRole("button", { name: "Save pricing" }).isDisabled());
          } finally { await page.unroute("**/api/settings/pricing"); }
          await input.fill("7");
          await page.getByRole("button", { name: "Reset edits" }).click();
          check(`${viewportName} reset discards the draft`, await input.inputValue() === original && (await status.innerText()).includes("Discarded"));
          await page.getByRole("button", { name: /Show more rates for/ }).first().click();
          check(`${viewportName} more rates expand with labelled inputs`, await page.locator(".pricing-extra-row .price-field").count() === 5);
          const extraLayout = await page.locator(".pricing-extra-row").first().evaluate((row) => {
            const grid = row.querySelector(".pricing-extra-grid");
            return { ratio: grid.getBoundingClientRect().width / row.getBoundingClientRect().width, columns: getComputedStyle(grid).gridTemplateColumns.split(" ").length };
          });
          check(`${viewportName} expanded rates use the full card width`, extraLayout.ratio >= 0.85 && extraLayout.columns >= 2, JSON.stringify(extraLayout));
          if (viewportName === "desktop") {
            const extra = await page.locator(".settings-table-wrap").evaluate((wrap) => wrap.scrollWidth - wrap.clientWidth);
            check("desktop pricing editor fits without horizontal scroll", extra <= 1, extra);
          }
          await noOverflow("settings-pricing");
          await shot("settings-pricing-expanded");
        } finally {
          page.off("dialog", onDialog);
        }
      });

      await step("session detail opens from sessions list", async () => {
        await open("/sessions?range=all");
        await page.getByPlaceholder("Search sessions...").fill("e2e");
        await visible(page.locator(".clickable-row")).locator("td").first().click();
        await page.waitForURL(/\/sessions\/.+/);
        await ready();
        await noOverflow("session-detail");
        await shot("session-detail");
        await page.getByRole("button",{name:"Back to sessions"}).click();
        await ready();
        check(`${viewportName} session search survives detail`,await page.getByPlaceholder("Search sessions...").inputValue()==="e2e");
      });

      await step("long real-world titles stay readable", async () => {
        await open("/sessions?range=all");
        await page.getByPlaceholder("Search sessions...").fill("Checkout regression");
        const rows = page.locator(".sessions-table tbody tr");
        await rows.first().waitFor();
        const sizes = await rows.evaluateAll((nodes) => nodes.map((row) => {
          const title = row.querySelector(".session-title-link");
          return { row: Math.round(row.getBoundingClientRect().height), lines: Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight)), text: title.textContent };
        }));
        check(`${viewportName} long titles stay compact in the list`, sizes.length >= 2 && sizes.every((size) => size.row <= (viewportName === "desktop" ? 120 : 340) && size.lines <= 2), JSON.stringify(sizes.map(({ row, lines }) => ({ row, lines }))));
        check(`${viewportName} long title preview is clean and title-first`, sizes.every((size) => size.text.startsWith("Checkout regression") && !/[<`*]/.test(size.text)), sizes[0]?.text.slice(0, 120));
        await noOverflow("sessions-long-title");
        await shot("sessions-long-title");
        await open("/sessions?range=all&source=codex");
        await page.getByPlaceholder("Search sessions...").fill("Checkout regression");
        // Keyboard path: the title button is the row's focus target.
        await page.locator(".sessions-table tbody tr button.session-title-link").first().focus();
        await page.keyboard.press("Enter");
        await page.waitForURL(/\/sessions\/.+/);
        await ready();
        const headerClash = await page.evaluate(() => {
          const notice = document.querySelector(".page-filter-notice")?.getBoundingClientRect();
          const actions = document.querySelector(".page-header-actions")?.getBoundingClientRect();
          if (!notice || !actions) return "missing notice or actions";
          const overlap = notice.left < actions.right && actions.left < notice.right && notice.top < actions.bottom && actions.top < notice.bottom;
          return overlap ? `notice ${Math.round(notice.left)}-${Math.round(notice.right)} overlaps actions ${Math.round(actions.left)}-${Math.round(actions.right)}` : "";
        });
        check(`${viewportName} filtered session detail header keeps the notice clear of actions`, headerClash === "", headerClash);
        const lines = await page.locator(".session-detail-heading h2").evaluate((title) => Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight)));
        check(`${viewportName} detail title is clamped above the metrics`, lines <= 3, lines);
        await page.getByRole("button", { name: /Show original/ }).click();
        const original = await page.locator("#session-original-title").innerText();
        check(`${viewportName} detail shows the full original title`, original.trim() === fixtures.longTitle.trim(), `${original.length} vs ${fixtures.longTitle.length}`);
        await noOverflow("session-long-title");
        await shot("session-long-title");
      });

      await step("every session row is identifiable", async () => {
        await open("/sessions?range=all");
        const rows = await page.locator(".sessions-table tbody tr").evaluateAll((nodes) => nodes.map((row) => `${row.querySelector(".session-title-link")?.textContent}|${row.querySelector(".session-title-meta")?.textContent ?? ""}`));
        check(`${viewportName} no two session rows read the same`, rows.length >= 10 && new Set(rows).size === rows.length, rows.join(" / ").slice(0, 400));
        check(`${viewportName} untitled sessions drop the source prefix`, rows.every((row) => !/Session (gemini-c|e2e-copi)/.test(row)), rows.join(" / ").slice(0, 400));
        check(`${viewportName} sessions default to seven key columns`, await page.locator(".sessions-table thead th").count() === 7);
        const split = rows.filter((row) => row.startsWith("Refactor billing export pipeline|"));
        check(`${viewportName} split Claude rows name their day`, split.length >= 2 && new Set(split).size === split.length && split.every((row) => / · [A-Z][a-z]{2} \d{1,2}/.test(row)), split.join(" / "));
      });

      await step("session rows fit with real-world repo and agent names", async () => {
        // Real dashboards have long repo names and IDE surfaces; the fixtures use short ones, so set realistic text in place.
        if (viewportName === "desktop") await page.setViewportSize({ width: 1280, height: 800 });
        try {
          await open("/sessions?range=all");
          const result = await page.evaluate(() => {
            const restore = [];
            const setText = (element, value) => {
              if (!element) return;
              const node = [...element.childNodes].find((child) => child.nodeType === Node.TEXT_NODE) ?? element.appendChild(document.createTextNode(""));
              restore.push([node, node.nodeValue]);
              node.nodeValue = value;
            };
            for (const cell of document.querySelectorAll(".sessions-table .session-repo-cell .truncate")) setText(cell, "acme-platform-monorepo-payments-reconciliation-service");
            for (const cell of document.querySelectorAll(".sessions-table .agent-cell small")) setText(cell, "Visual Studio Code - Insiders");
            const wrap = document.querySelector(".sessions-table").closest(".table-wrap");
            const cells = [...document.querySelectorAll(".sessions-table tbody td")].filter((td) => td.scrollWidth > td.clientWidth + 1).map((td) => `${td.dataset.label ?? "Session"} ${td.scrollWidth}>${td.clientWidth}`);
            const out = { available: wrap.clientWidth, table: document.querySelector(".sessions-table").scrollWidth, overflowingCells: cells.slice(0, 5) };
            for (const [node, value] of restore) node.nodeValue = value;
            return out;
          });
          check(`${viewportName} seven session columns fit the table area`, result.table <= result.available + 1, JSON.stringify(result));
          check(`${viewportName} no session cell overflows`, result.overflowingCells.length === 0, JSON.stringify(result));
          const truncated = await page.locator(".sessions-table .session-repo-cell [title]").first().getAttribute("title");
          check(`${viewportName} truncated repo keeps its full name`, Boolean(truncated), truncated);
        } finally {
          if (viewportName === "desktop") await page.setViewportSize(viewports.desktop.viewport);
        }
      });

      await step("efficiency loads without the full dashboard and reuses its report", async () => {
        const seen = [];
        const record = (request) => {
          const requestUrl = new URL(request.url());
          if (requestUrl.pathname === "/api/dashboard" || requestUrl.pathname === "/api/efficiency") seen.push(requestUrl.pathname + (requestUrl.searchParams.has("optionsOnly") ? "?options" : ""));
        };
        page.on("request", record);
        try {
          const options = page.waitForResponse((response) => response.url().includes("optionsOnly=1"));
          await open("/efficiency?range=all");
          await page.getByText("Model and effort", { exact: true }).waitFor();
          const choices = await (await options).json();
          check(`${viewportName} direct efficiency skips the full dashboard`, !seen.includes("/api/dashboard") && seen.filter((item) => item === "/api/efficiency").length === 1, seen.join(","));
          check(`${viewportName} efficiency filters still get their choices`, choices.sourceTotals?.length >= 5 && !("sessions" in choices), Object.keys(choices).join(","));
          // Search loads this scope's sessions only once someone types, so the first report never waits for them.
          await visible(page.getByRole("button", { name: "Search and saved views" })).click();
          await page.getByLabel("Search current results").fill("Checkout regression");
          await page.locator(".found button", { hasText: "Checkout regression" }).first().waitFor();
          check(`${viewportName} efficiency search finds sessions on demand`, seen.includes("/api/dashboard") && await page.locator(".found button small", { hasText: "Session" }).count() > 0, seen.join(","));
          await page.keyboard.press("Escape");
          const spa = (target) => page.evaluate((next) => { history.pushState(null, "", next); window.dispatchEvent(new PopStateEvent("popstate")); }, target);
          await spa("/models?range=all");
          await ready();
          seen.length = 0;
          await spa("/efficiency?range=all");
          check(`${viewportName} repeat efficiency visit is instant`, await page.getByText("Model and effort", { exact: true }).isVisible() && /^Updated/.test(await page.locator(".report-status").innerText()), await page.locator(".report-status").count());
          await page.waitForTimeout(300);
          check(`${viewportName} repeat efficiency visit reuses the report`, !seen.includes("/api/efficiency"), seen.join(","));
          await page.getByRole("button", { name: "Filters", exact: true }).click();
          check(`${viewportName} efficiency filters open`, await page.locator("#more-filters").isVisible());
        } finally {
          page.off("request", record);
        }
        let broken = true;
        // A slow first read shows what is happening before the (here broken) report arrives.
        await page.route("**/api/efficiency**", (route) => broken ? new Promise((resolve) => setTimeout(resolve, 1500)).then(() => route.fulfill({ contentType: "application/json", body: "unreadable" })) : route.continue());
        try {
          await page.goto(new URL("/efficiency?range=all", url).toString());
          const loading = page.getByRole("status").filter({ hasText: "Building the efficiency report" });
          await loading.waitFor();
          check(`${viewportName} first efficiency read explains the wait`, await loading.getAttribute("aria-busy") === "true" && /reading local transcripts/i.test(await loading.innerText()));
          await shot("efficiency-loading");
          await page.getByText("Could not read the efficiency report.").waitFor();
          await shot("efficiency-error");
          broken = false;
          await page.getByRole("button", { name: "Retry" }).click();
          await page.getByText("Model and effort", { exact: true }).waitFor();
          check(`${viewportName} efficiency recovers after retry`, true);
        } finally {
          await page.unroute("**/api/efficiency**");
        }
      });

      await step("search follows the exact filters and scan", async () => {
        const spa = (target) => page.evaluate((next) => { history.pushState(null, "", next); window.dispatchEvent(new PopStateEvent("popstate")); }, target);
        const fullDashboard = [];
        const record = (request) => {
          const requestUrl = new URL(request.url());
          if (requestUrl.pathname === "/api/dashboard" && !requestUrl.searchParams.has("optionsOnly")) fullDashboard.push(requestUrl.search);
        };
        const dialog = page.getByRole("dialog", { name: "Search and saved views" });
        const search = async (term) => {
          await page.getByLabel("Search current results").fill(term);
          await dialog.getByRole("status").waitFor({ state: "hidden", timeout: 30_000 }).catch(() => {});
          return dialog.locator(".found button").evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ""));
        };
        page.on("request", record);
        try {
          // The unfiltered dashboard is already in memory; a filtered Efficiency must never search it.
          await open("/?range=all");
          await spa("/efficiency?range=all&source=gemini-cli");
          await page.locator(".report-status").waitFor();
          fullDashboard.length = 0;
          await visible(page.getByRole("button", { name: "Search and saved views" })).click();
          const outOfScope = await search("e2e-alpha");
          check(`${viewportName} filtered efficiency search hides out-of-scope repos`, outOfScope.length === 0 && fullDashboard.some((item) => item.includes("source=gemini-cli")), JSON.stringify({ outOfScope, fullDashboard }));
          const repo = await search("e2e-beta");
          check(`${viewportName} filtered efficiency search finds in-scope repos`, repo.some((hit) => hit.startsWith("Repo")), repo.join(" | "));
          const otherModels = await search("claude");
          check(`${viewportName} filtered efficiency search hides other agents' models and sessions`, otherModels.length === 0, otherModels.join(" | "));
          const scoped = await search("gemini");
          check(`${viewportName} filtered efficiency search finds models and sessions in scope`, scoped.some((hit) => hit.startsWith("Model")) && scoped.some((hit) => hit.startsWith("Session")), scoped.join(" | "));
          await page.keyboard.press("Escape");
          // A rescan starts a new generation, so search loads again instead of reusing pre-rescan results.
          const before = fullDashboard.length;
          await page.locator(".page-header").getByRole("button", { name: "Refresh local scan" }).click();
          await page.locator(".report-status").filter({ hasText: /^Updated/ }).waitFor({ timeout: 60_000 });
          await visible(page.getByRole("button", { name: "Search and saved views" })).click();
          const afterRescan = await search("gemini");
          check(`${viewportName} search reloads after a rescan`, fullDashboard.length > before && afterRescan.some((hit) => hit.startsWith("Session")), JSON.stringify(fullDashboard));
          await page.keyboard.press("Escape");
          for (const target of ["/capacity", "/rtk?range=all"]) {
            await spa(target);
            await page.waitForURL((current) => current.pathname === target.split("?")[0]);
            check(`${viewportName} ${target.split("?")[0]} offers no stale search`, await page.getByRole("button", { name: "Search and saved views" }).count() === 0);
          }
        } finally {
          page.off("request", record);
        }
        // Duplicate titles: each title button is described by its own short id.
        await open("/sessions?range=all&source=claude");
        const descriptions = await page.getByRole("button", { name: "Refactor billing export pipeline" }).evaluateAll((buttons) => buttons.map((button) => document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent ?? ""));
        check(`${viewportName} duplicate session titles have distinct descriptions`, descriptions.length >= 2 && descriptions.every(Boolean) && new Set(descriptions).size === descriptions.length, descriptions.join(" / "));
        // The mixed-model Codex session shows its main model; searching that model finds it.
        await open("/sessions?range=all&source=codex");
        await page.getByPlaceholder("Search sessions...").fill("gpt-6.3-astra");
        const mixedRows = await page.locator(".sessions-table tbody tr").filter({ hasText: "+1 more" }).count();
        check(`${viewportName} sessions search matches the displayed main model`, mixedRows >= 1, mixedRows);
      });

      await step("UI source filter reaches API", async () => {
        const [filteredResponse] = await Promise.all([
          page.waitForResponse((response) => response.url().includes("/api/dashboard") && response.url().includes("source=antigravity"), { timeout: 30_000 }),
          page.goto(new URL("/sessions?range=all&source=antigravity", url).toString()),
        ]);
        const filteredBody = await filteredResponse.json();
        await ready();
        check(`${viewportName} UI source filter reaches API`, filteredBody.sessions?.length > 0 && filteredBody.sessions.every((session) => session.sourceClient === "antigravity"), JSON.stringify(countBySource(filteredBody.sessions ?? [])));
        await shot("sessions-filtered-antigravity");
      });

      let settingsBody = "";
      await step("settings lists sources", async () => {
        await open("/settings?range=all");
        settingsBody = await text();
        for (const label of [/antigravity/i, /gemini[ -]cli/i, /opencode/i, /cursor/i]) check(`${viewportName} settings shows source ${label.source}`, label.test(settingsBody));
        // Cursor is opt-in: the default Settings view links to its toggle, which must start off.
        await visible(page.getByRole("button", { name: /enable cursor in data sources/i })).click({ timeout: 10_000 });
        const cursorToggle = visible(page.getByRole("checkbox", { name: /experimental cursor source/i }));
        check(`${viewportName} settings cursor opt-in is off by default`, !(await cursorToggle.isChecked({ timeout: 10_000 })));
        check(`${viewportName} settings data sources tab is selected`, (await visible(page.getByRole("tab", { name: "Data Sources" })).getAttribute("aria-selected")) === "true");
      });

      // Cost Lab: loads /api/analysis, then historical pricing and a what-if model switch must re-query it.
      // Waiters are paired with their trigger in Promise.all so a failed trigger never leaves an unhandled rejection.
      const analysisAfter = (match, trigger) => Promise.all([page.waitForResponse((response) => response.url().includes("/api/analysis") && match(response.url()), { timeout: 30_000 }), trigger()]).then(([response]) => response);
      await step("cost lab loads analysis", async () => {
        const analysisResponse = await analysisAfter(() => true, () => open("/cost-lab?range=all"));
        check(`${viewportName} cost lab calls /api/analysis`, analysisResponse.ok());
        const body = await text();
        for (const probe of [/what-if|simulat/i, /cache/i, /week/i, /commit/i, /cost per session/i, /historical/i, /API-equivalent/i]) check(`${viewportName} cost lab shows ${probe.source}`, probe.test(body));
        await page.locator(".lab-tabs").getByText("Value Index").click();
        await page.getByLabel("Benchmark effort").selectOption("Low");
        check(`${viewportName} unranked Low configurations collapse behind a count`,await page.locator(".review-table tbody tr").count()===4);
        await page.getByRole("button",{name:"Show 11 unranked configurations"}).click();
        check(`${viewportName} all Low configurations`,await page.locator(".review-table tbody tr").count()===15);
        await noOverflow("value-index");
        await shot("value-index");
        await page.getByRole("button",{name:"Try rate card for GPT-6.2 Sol · Low"}).click();
        await page.locator(".sim-row").filter({hasText:"GPT-6.2 Sol"}).first().waitFor({timeout:8000});
        check(`${viewportName} replays an exact card from a benchmark`, true);
        await open("/cost-lab?range=all");
        for(const name of ["Weekly changes","Cache","Historical rates","Cost per session & commit"]){
          await page.locator(".lab-tabs").getByRole("button",{name,exact:true}).click();
          await noOverflow("cost-lab-"+name);
        }
        const tasks=await text();
        check(`${viewportName} cost lab shows the fixture commit`, tasks.includes(fixtures.commitSubject) || tasks.includes("e2e-alpha"));
        await page.locator(".lab-tabs").getByRole("button",{name:"Simulator"}).click();
        await noOverflow("cost-lab");
        await shot("cost-lab");
      });
      await step("cost lab historical pricing toggle", async () => {
        const toggle = visible(page.getByRole("group", { name: "Pricing used for this view" }).getByRole("button", { name: "Rates on request date" }));
        // Desktop proves keyboard access (Tab from the current-rates button, then Enter); mobile taps like a touch user.
        const activate = async () => {
          if (viewportName === "mobile") return toggle.tap({ timeout: 10_000 });
          await visible(page.getByRole("group", { name: "Pricing used for this view" }).getByRole("button", { name: "Current rates" })).focus();
          await page.keyboard.press("Tab");
          check(`${viewportName} cost lab historical toggle is reachable by Tab`, await toggle.evaluate((element) => element === document.activeElement));
          await page.keyboard.press("Enter");
        };
        const historical = await analysisAfter((requestUrl) => requestUrl.includes("pricing=historical"), activate);
        check(`${viewportName} cost lab historical toggle re-queries`, historical.ok());
        await ready();
        check(`${viewportName} cost lab historical toggle is pressed`, (await toggle.getAttribute("aria-pressed")) === "true");
        await shot("cost-lab-historical");
      });
      await step("cost lab what-if model switch", async () => {
        const source = visible(page.getByRole("combobox", { name: "Your usage" }));
        await (viewportName === "mobile" ? source.tap() : source.click());
        await page.getByRole("listbox", { name: "Your usage" }).waitFor();
        await page.waitForTimeout(300);
        // What a finger or pointer would really hit, so a sticky header or bar over the open list fails here.
        const covered = await source.evaluate((input) => {
          const list = document.querySelector(".picker-menu ul").getBoundingClientRect();
          const targets = [input, ...document.querySelectorAll(".picker-menu [role=option]")].filter((element) => {
            const box = element.getBoundingClientRect();
            const middle = box.top + box.height / 2;
            return element === input || (middle > list.top && middle < list.bottom && middle < innerHeight);
          });
          return { shown: targets.length - 1, blocked: targets.filter((element) => {
            const box = element.getBoundingClientRect();
            const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            return !element.contains(hit) && element !== hit;
          }).map((element) => element.textContent || element.tagName) };
        });
        check(`${viewportName} open model picker is not covered`, covered.shown > 0 && covered.blocked.length === 0, JSON.stringify(covered));
        await page.screenshot({ path: path.join(artifacts, `${viewportName}-picker-viewport.png`) });
        await source.fill("zznomatch");
        check(`${viewportName} picker empty state`, (await text()).includes("No matches. Try"));
        await source.press("Escape");
        await source.fill("anthropic sonnet 5.5");
        check(`${viewportName} provider alias search`, await page.getByRole("option", { name: /claude-sonnet-5-5/ }).count() === 1);
        const replayed = await analysisAfter((requestUrl) => requestUrl.includes("whatIfFrom=claude-sonnet-5-5"), () => source.press("Enter"));
        check(`${viewportName} older recorded models can be replayed`, (await replayed.json()).whatIf?.replayedModels.join() === "claude-sonnet-5-5");
        await ready();
        const add = page.getByRole("combobox", { name: /Add model/ });
        const press = async (name) => {
          await add.fill(name);
          const option = page.getByRole("listbox", { name: "Add model" }).getByRole("option").filter({ hasText: new RegExp(`^${name}[A-Z]`) }); // the provider follows the name
          await (viewportName === "mobile" ? option.tap() : option.click());
        };
        while (await page.locator(".sim-row").count()) await page.getByRole("button", { name: /^Remove / }).first().click();
        check(`${viewportName} simulator explains an empty comparison`, await page.locator(".sim-row").count() === 0 && (await text()).includes("Add up to three models to compare"));
        await add.click();
        const offered = await page.getByRole("listbox", { name: "Add model" }).getByRole("option").allInnerTexts();
        check(`${viewportName} simulator offers Luna and no outdated model`, offered.filter((option) => /^GPT-6 Luna\b/.test(option)).length === 1 && !offered.some((option) => /3\.5|Haiku 4|GPT-5/.test(option)), offered.join(" | ").replace(/\s+/g, " "));
        const switched = await analysisAfter((requestUrl) => requestUrl.includes("whatIf=gpt-6-luna"), () => press("GPT-6 Luna"));
        const body = await switched.json();
        check(`${viewportName} cost lab what-if switch re-prices`, body.whatIf?.targetModel === "gpt-6-luna" && Number.isFinite(body.whatIf.simulatedCostUsd), JSON.stringify(body.whatIf ?? null).slice(0, 200));
        await ready();
        const additional = await analysisAfter((requestUrl) => requestUrl.includes("compare=claude-opus-5-6"), () => press("Claude Opus 5.6"));
        await ready();
        check(`${viewportName} two simulations on one snapshot`, (await additional.json()).comparisons.length === 1 && await page.locator(".sim-row").count() === 2);
        await analysisAfter((requestUrl) => requestUrl.includes("whatIf=gpt-6-luna") && requestUrl.includes("compare=claude-opus-5-6") && requestUrl.includes("whatIfFrom=claude-sonnet-5-5"), () => open("/cost-lab?range=all"));
        await page.locator(".sim-row").nth(1).waitFor();
        const names = () => page.locator(".sim-model span").allInnerTexts();
        check(`${viewportName} cost lab remembers the comparison`, (await names()).join() === "GPT-6 Luna,Claude Opus 5.6", (await names()).join());
        await page.locator(".sim-estimate").nth(1).waitFor();
        const bounds = await page.locator(".sim-row").nth(viewportName === "mobile" ? 0 : 1).evaluate((row) => {
          window.scrollTo(0, 0);
          return [".sim-estimate", ".sim-change strong"].map((part) => { const box = row.querySelector(part).getBoundingClientRect(); return { width: box.width, height: box.height, top: box.top, bottom: box.bottom, left: box.left, right: box.right, fits: box.width > 0 && box.height > 0 && box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth }; });
        });
        check(`${viewportName} simulator results fit the first screen`, bounds.every((box) => box.fits), JSON.stringify(bounds));
        await noOverflow("cost-lab-what-if");
        await page.getByRole("button", { name: "Details for GPT-6 Luna" }).click();
        check(`${viewportName} details open inside their row`, await page.locator(".sim-row").first().getByText("By recorded model").isVisible());
        await noOverflow("cost-lab-details");
        // Keyboard: change a model in place, and focus returns to that row's control.
        await page.getByRole("button", { name: "Change Claude Opus 5.6" }).focus();
        await page.keyboard.press("Enter");
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Change Claude Opus 5.6");
        await page.keyboard.press("Enter");
        await page.keyboard.type("neon");
        await analysisAfter((requestUrl) => requestUrl.includes("compare=gemini-4-neon"), () => page.keyboard.press("Enter"));
        await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Change Gemini 4 Neon");
        check(`${viewportName} keyboard changes a model in place`, (await names()).join() === "GPT-6 Luna,Gemini 4 Neon", (await names()).join());
        await shot("cost-lab-what-if");
      });
      await step("cost lab keeps its result between pages and forgets choices with local data", async () => {
        const pick = () => page.evaluate(() => Object.keys(localStorage).some((key) => key.endsWith("repospend.costLab.v1")));
        check(`${viewportName} cost lab remembers a comparison`, await pick());
        await open("/cost-lab?range=all");
        await page.locator(".sim-row").first().waitFor();
        await page.evaluate(() => { history.pushState(null, "", "/repos?range=all"); window.dispatchEvent(new PopStateEvent("popstate")); });
        await page.locator(".repo-table").waitFor();
        let requests = 0;
        const count = (request) => { if (request.url().includes("/api/analysis")) requests += 1; };
        page.on("request", count);
        await page.evaluate(() => { history.pushState(null, "", "/cost-lab?range=all"); window.dispatchEvent(new PopStateEvent("popstate")); });
        await page.locator(".sim-row").first().waitFor();
        page.off("request", count);
        check(`${viewportName} returning to cost lab reuses its fresh result`, requests === 0, requests);

        // Past the fresh window the same choices update in the background, and the saved comparison stays.
        const go = (route) => page.evaluate((next) => { history.pushState(null, "", next); window.dispatchEvent(new PopStateEvent("popstate")); }, route);
        let release;
        const held = new Promise((resolve) => { release = resolve; });
        const hold = async (route) => { await held; await route.continue().catch(() => {}); }; // The page may have dropped it already.
        await go("/repos?range=all");
        await page.locator(".repo-table").waitFor();
        await page.route("**/api/analysis*", hold);
        try {
          await page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 61_000; });
          await go("/cost-lab?range=all");
          await page.locator(".report-status", { hasText: "Updating · showing results from" }).waitFor();
          check(`${viewportName} an older comparison stays visible while it updates`, await page.locator(".sim-estimate").count() > 0 && !(await text()).includes("Calculating…"));
          await page.getByRole("group", { name: "Pricing used for this view" }).getByRole("button", { name: "Rates on request date" }).click();
          await page.getByText("Calculating…").first().waitFor();
          check(`${viewportName} a comparison for other choices stays hidden while updating`, await page.locator(".sim-estimate").count() === 0 && !(await page.locator(".sim-table").innerText()).includes("$"));
          release();
          await page.locator(".sim-estimate").first().waitFor();
        } finally {
          release();
          await page.unroute("**/api/analysis*", hold);
        }

        await page.route("**/api/settings/local-data", (route) => route.fulfill({ json: { path: "fixture", removed: true } }));
        try {
          await open("/settings?range=all");
          page.once("dialog", (dialog) => dialog.accept());
          await visible(page.getByRole("tab", { name: "Advanced" })).click();
          await visible(page.getByRole("button", { name: "Clear local RepoSpend data" })).click();
          for (let i = 0; i < 50 && await pick(); i += 1) await page.waitForTimeout(100);
          check(`${viewportName} clearing local data forgets cost lab choices`, !(await pick()));
          await analysisAfter((requestUrl) => !requestUrl.includes("whatIf="), () => open("/cost-lab?range=all"));
          check(`${viewportName} cost lab opens with its default again`, true);
        } finally { await page.unroute("**/api/settings/local-data"); }
      });
      check(`${viewportName} copy says API-equivalent`, /API-equivalent/i.test(settingsBody + repoBody + (await text())));

      check(`${viewportName} provider mock saw no unexpected calls`, !fs.readFileSync(providerLog, "utf8").includes("UNEXPECTED"), fs.readFileSync(providerLog, "utf8"));
      check(`${viewportName} provider checks start with the dashboard on any page`, new Set(providerChecks).size > 2 && !providerChecks.includes("none"), providerChecks.join(","));
      check(`${viewportName} made no external requests`, external.length === 0, external.join(", "));
      check(`${viewportName} no page or console errors`, errors.length === 0, errors.join(" | "));
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

// The reports behind Cost lab, Efficiency and RTK must be finished before anyone opens those pages.
async function preparedReportChecks({ browser, options, origin, viewportName, step }) {
  const reportPaths = ["/api/analysis", "/api/efficiency", "/api/rtk"];
  const until = async (test, what) => {
    for (let i = 0; i < 400; i += 1) { if (await test()) return; await new Promise((resolve) => setTimeout(resolve, 50)); }
    throw new Error("timed out waiting for " + what);
  };
  /** A first visit in its own storage, with every API request and every loading placeholder recorded. */
  const visit = async (body, saved) => {
    const context = await browser.newContext({ ...options, colorScheme: "dark", timezoneId: "UTC" });
    try {
      await context.route((target) => target.origin !== origin && target.protocol.startsWith("http"), (route) => route.abort());
      await context.addInitScript((choice) => {
        if (choice && !localStorage.getItem("repospend.costLab.v1")) localStorage.setItem("repospend.costLab.v1", choice);
        window.placeholders = [];
        const placeholder = /Repricing local usage|Calculating…|Building the efficiency report|Reading (local|RTK)[^.…]*…/;
        new MutationObserver(() => {
          const match = document.querySelector("main")?.innerText.match(placeholder);
          if (match) window.placeholders.push(match[0]);
        }).observe(document, { childList: true, subtree: true, characterData: true });
      }, saved && JSON.stringify(saved));
      const page = await context.newPage();
      page.setDefaultTimeout(20_000);
      const all = [];
      page.on("request", (request) => {
        const target = new URL(request.url());
        if (target.pathname.startsWith("/api/")) all.push({ request, path: target.pathname, params: target.searchParams, url: target.pathname + target.search, ahead: request.headers()["x-repospend-priority"] === "background", state: "open", started: all.length, running: all.filter((item) => item.state === "open" && reportPaths.includes(item.path)).length });
      });
      const end = (state) => (request) => { const item = all.find((entry) => entry.request === request); if (item) { item.state = state; item.finishedAfter = all.length; } };
      page.on("requestfinished", end("done"));
      page.on("requestfailed", end("dropped"));
      const reports = () => all.filter((item) => reportPaths.includes(item.path));
      const done = (path) => reports().filter((item) => item.path === path && item.state === "done");
      const prepared = async (since = 0) => {
        await until(() => reports().slice(since).some((item) => item.path === "/api/rtk" && item.state === "done") && reports().every((item) => item.state !== "open"), "prepared reports");
        await page.waitForTimeout(200);
      };
      const show = async (name, section) => {
        const nav = page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name });
        if (!(await nav.filter({ visible: true }).count())) await page.getByRole("button", { name: /menu|navigation|expand sidebar/i }).filter({ visible: true }).first().click({ timeout: 2_000 }).catch(() => {});
        await nav.filter({ visible: true }).first().click();
        if (section) await page.getByRole("navigation", { name: "Diagnostics" }).getByRole("button", { name: section }).click();
      };
      const spa = (target) => page.evaluate((next) => { history.pushState(null, "", next); window.dispatchEvent(new PopStateEvent("popstate")); }, target);
      const goto = (target) => page.goto(new URL(target, origin).toString());
      /** Holds or breaks matching requests until `release`. */
      const hold = async (pattern) => {
        let release;
        const held = new Promise((resolve) => { release = resolve; });
        await page.route(pattern, async (route) => { await held; await route.continue().catch(() => {}); });
        return release;
      };
      await body({ page, all, reports, done, prepared, show, spa, goto, hold });
    } finally {
      await context.close();
    }
  };
  const list = (items) => items.map((item) => `${item.state}${item.ahead ? "" : " (page)"} ${item.url}`).join(" | ");
  const name = (label) => `${viewportName} ${label}`;

  const saved = { targets: ["gpt-6-luna", "claude-opus-5-6"], from: "claude-sonnet-5-5" };
  // The dashboard's default dates, a rolling window and a filtered scope, with the default and a saved comparison.
  for (const [label, start, choice] of [["default comparison", "/", undefined], ["saved comparison", "/?range=all", saved], ["rolling 24 hours", "/?range=last24&source=claude", undefined]]) {
    await step(`reports are ready before the first click (${label})`, () => visit(async ({ page, all, reports, done, prepared, show, goto }) => {
      // The Claude fixture ran yesterday at 14:00 UTC, so a rolling day is read from yesterday 20:00, whatever the time is now.
      if (start.includes("last24")) await page.clock.setFixedTime(new Date().setUTCHours(0, 0, 0, 0) - 4 * 3_600_000);
      await goto(start);
      await prepared();
      const before = reports();
      const simulated = before.filter((item) => item.path === "/api/analysis" && item.params.has("whatIf"));
      const wanted = choice ? simulated[0]?.params.get("whatIf") === "gpt-6-luna" && simulated[0].params.getAll("compare").join() === "claude-opus-5-6" && simulated[0].params.get("whatIfFrom") === "claude-sonnet-5-5" : simulated.length === 1;
      check(name(`prepares every report before the first click (${label})`), before.every((item) => item.state === "done" && item.ahead) && wanted && done("/api/analysis").length === (choice ? 1 : 2) && done("/api/efficiency").length === 1 && done("/api/rtk").length === 1, list(before));
      const dashboard = all.find((item) => item.path === "/api/dashboard" && !item.params.has("optionsOnly"));
      check(name(`prepares one report at a time after the open page has its data (${label})`), dashboard?.finishedAfter <= before[0].started && before.every((item) => item.running === 0), JSON.stringify({ dashboard: dashboard?.finishedAfter, first: before[0].started }));
      const scope = (item) => ["from", "to", "source", "repo", "model"].map((key) => item.params.get(key)).join();
      check(name(`prepares only the selected scope (${label})`), before.every((item) => scope(item) === scope(dashboard)) && !all.some((item) => /rtk\/global|cache\/warm/.test(item.path)), list(before));
      await page.evaluate(() => { window.placeholders = []; });
      await show("Cost Lab");
      await page.locator(".sim-estimate").first().waitFor();
      const rows = await page.locator(".sim-estimate").count();
      await show("Efficiency");
      await page.getByText("Model and effort", { exact: true }).waitFor();
      await show("Diagnostics", "RTK");
      await page.getByText("No RTK history yet").waitFor();
      await show("Cost Lab");
      await page.locator(".sim-estimate").first().waitFor();
      await page.waitForTimeout(400);
      const placeholders = await page.evaluate(() => window.placeholders);
      check(name(`opening prepared pages asks for nothing again (${label})`), reports().length === before.length, list(reports().slice(before.length)));
      check(name(`opening prepared pages shows no loading state (${label})`), placeholders.length === 0 && rows === (choice ? 2 : 1), JSON.stringify({ placeholders, rows }));
    }, choice));
  }

  await step("opening a page joins its report in flight", () => visit(async ({ page, all, reports, prepared, show, goto, hold }) => {
    const release = await hold("**/api/analysis*");
    try {
      await goto("/?range=all");
      await until(() => reports().length === 1, "the first prepared report");
      await show("Cost Lab");
      await page.getByText("Repricing local usage…").waitFor();
      await page.waitForTimeout(300);
      check(name("opening Cost lab joins the prepared request"), reports().filter((item) => item.path === "/api/analysis").length === 1 && reports()[0].state === "open", list(reports()));
      const opened = all.filter((item) => item.path === "/api/reports/opened").map((item) => item.request.headers()["x-repospend-report"]);
      check(name("the joined request is announced once as open"), opened.length === 1 && Boolean(opened[0]) && opened[0] === reports()[0].request.headers()["x-repospend-report"], JSON.stringify(opened));
    } finally { release(); }
    await page.locator(".sim-estimate").first().waitFor();
    await prepared();
    const urls = reports().map((item) => item.url);
    check(name("joined reports finish without duplicates"), new Set(urls).size === urls.length && reports().every((item) => item.state === "done"), list(reports()));
  }));

  await step("prepared reports follow the filters and wait for the open page", () => visit(async ({ page, all, reports, prepared, spa, goto, hold }) => {
    const releaseDashboard = await hold(/\/api\/dashboard\?(?!.*optionsOnly)/);
    const release = await hold("**/api/analysis*");
    try {
      await goto("/?range=all");
      await until(() => all.some((item) => item.path === "/api/dashboard"), "the dashboard request");
      await page.waitForTimeout(400);
      check(name("nothing is prepared while the open page is loading"), reports().length === 0, list(reports()));
      releaseDashboard();
      await until(() => reports().length === 1, "the first prepared report");
      await spa("/?range=all&source=claude");
      await until(() => reports()[0].state === "dropped", "the old scope to be dropped");
      check(name("changing a filter drops the old scope's report"), true);
    } finally { releaseDashboard(); release(); }
    await prepared();
    check(name("reports are prepared again for the new filter only"), reports().slice(1).length === 4 && reports().slice(1).every((item) => item.params.get("source") === "claude" && item.state === "done"), list(reports()));
    // A rescan makes every report old, so each one is prepared again.
    const count = reports().length;
    await page.getByRole("button", { name: "Refresh local scan" }).filter({ visible: true }).first().click();
    await prepared(count);
    check(name("a rescan prepares every report again"), new Set(reports().slice(count).map((item) => item.path)).size === 3, list(reports().slice(count)));
  }));

  await step("an old prepared report stays visible while it updates", () => visit(async ({ page, reports, prepared, show, goto, hold }) => {
    await goto("/?range=all");
    await prepared();
    const count = reports().length;
    const release = await hold("**/api/efficiency*");
    try {
      await page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 61_000; });
      await show("Efficiency");
      await page.locator(".report-status", { hasText: "Updating · showing results from" }).waitFor();
      check(name("a report over a minute old shows its time while it updates"), await page.getByText("Model and effort", { exact: true }).isVisible());
    } finally { release(); }
    await page.locator(".report-status", { hasText: /^Updated/ }).waitFor();
    const later = reports().slice(count);
    check(name("an old report updates once, as the user's own request"), later.length === 1 && !later[0].ahead, list(later));
  }));

  await step("a report that fails to prepare recovers on its page", () => visit(async ({ page, reports, done, show, goto }) => {
    let broken = true;
    await page.route("**/api/analysis*", (route) => broken ? route.fulfill({ status: 500, body: "broken" }) : route.continue());
    await goto("/?range=all");
    await until(() => done("/api/rtk").length === 1 && done("/api/efficiency").length === 1, "the other reports");
    check(name("a failed report stays quiet and does not stop the others"), !(await page.locator("body").innerText()).includes("Unable to run") && await page.locator(".recharts-wrapper:visible").count() > 0, list(reports()));
    await show("Cost Lab");
    await page.getByText("Unable to run the local cost analysis.").waitFor();
    broken = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await page.locator(".sim-estimate").first().waitFor();
    check(name("retry recovers a report that failed to prepare"), true);
  }));

  await step("cost lab does not wait for the dashboard", () => visit(async ({ page, prepared, show, goto, hold }) => {
    await goto("/efficiency?range=all");
    await prepared();
    const release = await hold(/\/api\/dashboard\?(?!.*optionsOnly)/);
    try {
      await page.evaluate(() => { window.placeholders = []; });
      await show("Cost Lab");
      await page.locator(".sim-estimate").first().waitFor();
      const body = await page.locator("body").innerText();
      check(name("prepared Cost lab opens while the dashboard is still loading"), !body.includes("Loading local usage") && (await page.evaluate(() => window.placeholders)).length === 0, body.slice(0, 200));
      await page.locator(".lab-tabs").getByText("Value Index").click();
      await page.getByText("Your request counts have not loaded yet.").waitFor();
    } finally { release(); }
    await page.getByText("Your request counts have not loaded yet.").waitFor({ state: "detached" });
    await page.getByText("Your most used").waitFor();
    check(name("Value Index adds your usage when the dashboard arrives"), true);
  }));

  await step("cost lab never shows or exports another scope", () => visit(async ({ page, prepared, spa, goto, hold }) => {
    await goto("/cost-lab?range=all");
    await prepared();
    await page.locator(".lab-tabs").getByText("Weekly changes").click();
    await page.getByText("Preview weekly report").click();
    const download = page.getByRole("button", { name: "Download Markdown" });
    check(name("a current weekly report can be exported"), await download.isEnabled());
    let broken = true;
    const fail = (route) => broken ? route.fulfill({ status: 500, body: "broken" }) : route.continue();
    await page.route("**/api/analysis*", fail);
    await spa("/cost-lab?range=all&source=claude");
    await page.getByText("Unable to run the local cost analysis.").waitFor();
    check(name("a failed filter change shows none of the old numbers"), await page.locator(".week-preview").count() === 0 && !(await page.locator(".cost-lab").innerText()).includes("$"));
    await page.locator(".lab-tabs").getByText("Simulator").click();
    check(name("a failed filter change keeps the tabs, rates and picked models"), await page.locator(".sim-row").count() === 1 && (await page.locator(".sim-row").innerText()).includes("Not calculated") && await page.getByRole("button", { name: "Rates on request date" }).isEnabled() && await page.getByRole("combobox", { name: /Add model/ }).isEnabled());
    await page.locator(".lab-tabs").getByText("Weekly changes").click();
    broken = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await page.getByText("Preview weekly report").click();
    await download.waitFor();
    await prepared();
    await page.unroute("**/api/analysis*", fail);
    const release = await hold("**/api/analysis*");
    try {
      await page.getByRole("button", { name: "Refresh local scan" }).filter({ visible: true }).first().click();
      await page.getByText("Repricing local usage…").waitFor();
      check(name("a rescan withdraws the old weekly report"), await page.locator(".week-preview").count() === 0);
      await page.locator(".lab-tabs").getByText("Simulator").click();
      const lab = await page.locator(".cost-lab").innerText();
      check(name("a rescan keeps the Cost lab controls without old figures"), await page.locator(".sim-row").count() === 1 && lab.includes("Calculating…") && !lab.includes("$"), lab);
      await page.locator(".lab-tabs").getByText("Weekly changes").click();
    } finally { release(); }
    await page.getByText("Preview weekly report").click();
    await download.waitFor();
    check(name("the weekly report returns after the rescan"), await download.isEnabled());
  }));

  await step("RTK keeps its last report when the history cannot be read", () => visit(async ({ page, reports, prepared, show, goto }) => {
    const row = { label: "e2e-alpha", repoKey: "e2e-alpha", eligible: 7, gross: 4321, input: 9000, output: 4679, oversized: 0, largestOutput: 900 };
    const report = { total: row, repos: [row], agents: [row], families: [row], retrieved: null, linked: 0, unlinked: 0, earliest: null, invalid: 0 };
    let body = report;
    await page.route("**/api/rtk?*", (route) => route.fulfill({ json: body }));
    await goto("/?range=all");
    await prepared();
    body = { status: "unreadable" };
    await page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 61_000; });
    await show("Diagnostics", "RTK");
    await page.locator(".report-status", { hasText: "Couldn’t update · showing results from" }).waitFor();
    check(name("an unreadable RTK history keeps the last figures"), await page.getByText("Initial command output").isVisible() && await page.getByText("9,000 input → 4,679 output").isVisible());
    body = report;
    await page.locator(".report-status").getByRole("button", { name: "Retry" }).click();
    await page.locator(".report-status", { hasText: /^Updated/ }).waitFor();
    body = { status: "unreadable" };
    const count = reports().length;
    await page.getByRole("button", { name: "Refresh local scan" }).filter({ visible: true }).first().click();
    await page.getByText("RTK history could not be read.").waitFor();
    await prepared(count);
    body = { status: "missing" };
    await page.getByRole("button", { name: "Retry" }).click();
    await page.getByText("No RTK history yet").waitFor();
    check(name("RTK explains an unreadable history and can retry"), true);
  }));

  await step("large simulator amounts never collide", () => visit(async ({ page, goto }) => {
    await page.route("**/api/analysis*", async (route) => {
      const json = await (await route.fetch()).json();
      for (const [i, result] of [json.whatIf, ...(json.comparisons ?? [])].entries()) if (result) Object.assign(result, { actualCostUsd: 9876.54, simulatedCostUsd: i ? 1234.56 : 98765.43, comparableRequests: 123456, comparableAggregates: 23456, excludedRequests: 23456, excludedAggregates: 3456 });
      Object.assign(json.totals, { knownCostUsd: 98765.43, unpricedRequests: 23456, unpricedAggregates: 3456 });
      await route.fulfill({ json });
    });
    await goto("/cost-lab?range=all");
    await page.locator(".sim-estimate").nth(1).waitFor();
    const problems = [];
    for (const width of viewportName === "mobile" ? [320, 390, 768] : [821, 1024, 1440]) for (const scale of [1, 1.3]) {
      await page.setViewportSize({ width, height: 844 });
      problems.push(...await page.evaluate(({ width, scale }) => {
        const all = [...document.querySelectorAll(".sim-row, .sim-row *")];
        for (const node of all) node.style.fontSize = "";
        const sizes = all.map((node) => parseFloat(getComputedStyle(node).fontSize) * scale);
        if (scale !== 1) all.forEach((node, i) => { node.style.fontSize = sizes[i] + "px"; });
        const found = [];
        for (const row of document.querySelectorAll(".sim-row")) {
          const parts = [".sim-model", ".sim-estimate", ".sim-change strong", ".sim-change small", ".sim-recorded", ".sim-compared", ".sim-actions"].map((part) => {
            const range = document.createRange(); range.selectNodeContents(row.querySelector(part));
            return { part, box: range.getBoundingClientRect() };
          });
          parts.forEach(({ part, box }, i) => {
            if (!(box.width > 0) || box.left < 0 || box.right > document.documentElement.clientWidth + 1) found.push(`${width}x${scale} ${part} ${Math.round(box.left)}-${Math.round(box.right)}`);
            for (const other of parts.slice(i + 1)) if (Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left) > 1 && Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top) > 1) found.push(`${width}x${scale} ${part} overlaps ${other.part}`);
          });
        }
        for (const input of document.querySelectorAll(".sim-controls input")) if (input.scrollWidth > input.clientWidth + 1) found.push(`${width}x${scale} "${input.value}" is cut off`);
        if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) found.push(`${width}x${scale} page overflow ${document.documentElement.scrollWidth}`);
        return found;
      }, { width, scale }));
      if (width === 320 && scale === 1) {
        const layout = await page.evaluate(() => {
          window.scrollTo(0, 0);
          const box = (selector) => [...document.querySelectorAll(selector)].map((node) => { const { top, bottom, left, right, width, height } = node.getBoundingClientRect(); return { top, bottom, left, right, width, height, clipped: node.scrollWidth > node.clientWidth + 1 }; });
          return { label: getComputedStyle(document.querySelector(".sim-estimate"), "::before").content, height: innerHeight, width: innerWidth, results: [box(".sim-estimate")[0], box(".sim-change strong")[0]], rates: box(".pricing-strip button"), actions: box(".sim-actions button"), title: box(".sim-head h2")[0], icon: box(".sim-head h2 svg")[0] };
        });
        check(name("the first estimate and difference fit a 320px screen"), layout.results.every((box) => box.width > 0 && box.height > 0 && box.top >= 0 && box.bottom <= layout.height && box.left >= 0 && box.right <= layout.width), JSON.stringify(layout.results));
        check(name("stacked rows label the estimate"), layout.label === '"Estimate"', layout.label);
        check(name("rate choices share one line at 320px"), layout.rates.length === 2 && layout.rates[0].top === layout.rates[1].top && [...layout.rates, ...layout.actions].every((box) => box.height >= 44 && !box.clipped) && layout.title.height < 30 && layout.icon.top >= layout.title.top && layout.icon.bottom <= layout.title.bottom, JSON.stringify({ rates: layout.rates, title: layout.title, icon: layout.icon }));
        const rates = page.getByRole("group", { name: "Pricing used for this view" });
        check(name("short rate labels keep their full names"), await rates.getByRole("button", { name: "Current rates", exact: true }).count() === 1 && await rates.getByRole("button", { name: "Rates on request date", exact: true }).count() === 1);
      }
      if (width === 320 || width === 1024) await page.screenshot({ path: path.join(artifacts, `simulator-large-${width}-${scale}.png`), fullPage: true });
    }
    check(name("large simulator amounts stay apart and on screen"), problems.length === 0, problems.join(" | "));
  }, saved));

  await step("a page opened directly loads its own report first", () => visit(async ({ reports, prepared, goto }) => {
    await goto("/efficiency?range=all");
    await prepared();
    check(name("direct entry asks for its own report first, once"), reports()[0].path === "/api/efficiency" && !reports()[0].ahead && reports().filter((item) => item.path === "/api/efficiency").length === 1 && reports().slice(1).every((item) => item.ahead), list(reports()));
  }));
}

function checkPackageContents() {
  const packed = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: root, encoding: "utf8" });
  const parsed = json(packed.stdout);
  const files = ((Array.isArray(parsed) ? parsed[0] : Object.values(parsed ?? {})[0])?.files ?? []).map((file) => file.path); // npm 10 returns an array, npm 11 an object
  check("npm pack lists files", files.length > 0, packed.stderr);
  const forbidden = files.filter((file) => /^(\.logs|\.local|\.claude|\.codex|scripts|marketing|coverage|apps|packages)\/|e2e|fixture|\.env|\.tgz$|summary\.json$/i.test(file));
  check("npm package has no private/QA/generated files", forbidden.length === 0, forbidden.join(", "));
  for (const required of ["dist/cli.js", "dist/main.js", "dist/scan-worker.js", "web-dist/index.html", "README.md", "CHANGELOG.md", "docs/llms.txt", "docs/pricing.md", "docs/pricing-data.json", "docs/opencode-free-models.json"]) check(`npm package includes ${required}`, files.includes(required));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
    probe.on("error", reject);
  });
}

function serverUrl(child) {
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`server did not start: ${output}`)), 60_000);
    const onData = (chunk) => {
      output += chunk;
      const match = output.match(/RepoSpend dashboard: (\S+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("exit", (code) => reject(new Error(`server exited ${code}: ${output}`)));
  });
}
