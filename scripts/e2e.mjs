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
  const claudeSession = sessions.find((session) => session.sourceClient === "claude");
  // 2,000+40,000+10,000 (deduped) + 500+50,000+3,000 + untimed 300+1,000 = 106,800
  check("claude streamed duplicate deduped and untimed event kept", claudeSession?.inputTokens === 106_800, claudeSession?.inputTokens);

  const csv = run(["export", "--format", "csv"]);
  check("cli export csv has header + rows", csv.code === 0 && csv.out.trim().split("\n").length === sessions.length + 1, csv.err || csv.out.split("\n")[0]);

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
  server = spawn(process.execPath, [cli], { env: { ...env, REPOSPEND_PORT: String(port) }, cwd: home });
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
  check("api analysis weekly drivers see both weeks", a?.weekly?.current?.pricedRequests > 0 && a.weekly.previous.pricedRequests + a.weekly.previous.unpricedRequests > 0 && a.weekly.byModel.length > 0, JSON.stringify({ current: a?.weekly?.current, previous: a?.weekly?.previous }));
  check("api analysis task costs", a?.tasks?.taskCount > 0 && a.tasks.top.length > 0, JSON.stringify(a?.tasks && { taskCount: a.tasks.taskCount, priced: a.tasks.pricedTaskCount }));
  const commitRow = a?.commits?.rows?.find((row) => row.subject === fixtures.commitSubject);
  check("api analysis matches spend to the local git commit", a?.commits?.status === "ok" && commitRow?.knownCostUsd > 0 && commitRow.repoName === "e2e-alpha", JSON.stringify(a?.commits && { ...a.commits, rows: a.commits.rows.map((row) => row.subject) }));
  check("api analysis keeps spend outside the commit window unmatched", a?.commits?.unmatchedCostUsd > 0 && a.commits.unmatchedRequests > 0, a?.commits?.unmatchedCostUsd);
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
            const refresh = page.getByRole("button", { name: "Refresh provider usage" });
            await refresh.waitFor({ state: "visible", timeout: 5000 });
            check(`${viewportName} refresh is explicit`, await refresh.isEnabled());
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
            await page.getByText(/RTK history is missing/).waitFor();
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
        const first=page.locator(".model-chart-panel .drill-bar").first();
        await first.focus();
        await first.press("Enter");
        await page.waitForURL(current=>current.searchParams.has("model"));
        await ready();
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
      await step("Claude refresh timeout", async () => {
        await page.route("**/api/capacity", route => route.fulfill({
          json: { windows: [], failed: ["Claude Code"], claudeFailure: route.request().method() === "POST" ? "environment" : "timeout", unavailable: ["Claude Code"], refreshAvailableAt: 0 },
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
      await step("optional provider accounts", async () => {
        let detected = true;
        await page.route("**/api/capacity", route => route.fulfill({
          json: { windows: [], failed: [], unavailable: [], refreshAvailableAt: 0, copilotDetected: detected, cursorEnabled: detected },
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
        const target = visible(page.getByRole("combobox", { name: /as if it ran on/i }));
        await target.fill("zznomatch");
        check(`${viewportName} picker empty state`, (await text()).includes("No matches. Try"));
        await target.press("Escape");
        await target.fill("openai 6.3 astra");
        check(`${viewportName} provider alias search`,await page.getByRole("option",{name:/gpt-6.3-astra/}).count()===1);
        const switched = await analysisAfter((requestUrl) => requestUrl.includes("whatIf=gpt-6.3-astra"), () => target.press("Enter"));
        const body = await switched.json();
        check(`${viewportName} cost lab what-if switch re-prices`, body.whatIf?.targetModel === "gpt-6.3-astra" && Number.isFinite(body.whatIf.simulatedCostUsd), JSON.stringify(body.whatIf ?? null).slice(0, 200));
        await ready();
        const extra=page.getByRole("combobox",{name:"Compare model 2"});
        await extra.fill("opus 5.5");
        const option = page.getByRole("option",{name:/claude-opus-5-5 /}).first();
        const additional = await analysisAfter(url=>url.includes("compare=claude-opus-5-5"),()=>viewportName==="mobile"?option.tap():option.click());
        await ready();
        check(`${viewportName} two simulations on one snapshot`,(await additional.json()).comparisons.length===1 && await page.locator(".sim-row").count()===2);
        await noOverflow("cost-lab-what-if");
        await shot("cost-lab-what-if");
      });
      check(`${viewportName} copy says API-equivalent`, /API-equivalent/i.test(settingsBody + repoBody + (await text())));

      check(`${viewportName} made no external requests`, external.length === 0, external.join(", "));
      check(`${viewportName} no page or console errors`, errors.length === 0, errors.join(" | "));
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

function checkPackageContents() {
  const packed = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: root, encoding: "utf8" });
  const parsed = json(packed.stdout);
  const files = ((Array.isArray(parsed) ? parsed[0] : Object.values(parsed ?? {})[0])?.files ?? []).map((file) => file.path); // npm 10 returns an array, npm 11 an object
  check("npm pack lists files", files.length > 0, packed.stderr);
  const forbidden = files.filter((file) => /^(\.logs|\.local|\.claude|\.codex|scripts|marketing|coverage|apps|packages)\/|e2e|fixture|\.env|\.tgz$|summary\.json$/i.test(file));
  check("npm package has no private/QA/generated files", forbidden.length === 0, forbidden.join(", "));
  for (const required of ["dist/cli.js", "dist/main.js", "dist/scan-worker.js", "web-dist/index.html", "README.md", "CHANGELOG.md", "docs/llms.txt", "docs/pricing.md", "docs/pricing-data.json"]) check(`npm package includes ${required}`, files.includes(required));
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
