// Smoke-test the actual static export, with no RepoSpend API or network fallback.
import fs from "node:fs";
import assert from "node:assert/strict";
import { startDemo, launchBrowser } from "./demo-preview.mjs";

const { server, origin } = await startDemo();
const host = "https://demo.repospend.com";
const reports = ["/", "/agents", "/cost-lab", "/capacity", "/repos", "/sessions", "/models",
  "/efficiency", "/agent-friction", "/rtk", "/insights", "/settings"];

async function crawl(path, type) {
  const response = await fetch(origin + path);
  assert.equal(response.status, 200, path);
  assert.ok(response.headers.get("content-type")?.includes(type), path);
  return response.text();
}

async function checkHead(page, found = true) {
  const { pathname, search } = new URL(page.url());
  const robots = await page.locator('meta[name="robots"]').getAttribute("content");
  assert.equal(robots, found ? "index,follow" : "noindex,follow", page.url());
  const canonical = await page.locator('link[rel="canonical"]').evaluateAll(links => links.map(link => link.href));
  assert.deepEqual(canonical, found ? [host + pathname + search] : [], page.url());
}

let browser;
try {
  const robots = await crawl("/robots.txt", "text/plain");
  assert.equal(robots, `User-agent: *\nAllow: /\nSitemap: ${host}/sitemap.xml\n`);
  const sitemap = await crawl("/sitemap.xml", "xml");
  const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => new URL(match[1]));
  assert.equal(new Set(urls.map(url => url.href)).size, urls.length);
  const paths = urls.map(url => {
    assert.equal(url.origin, host);
    return url.pathname + url.search;
  });
  for (const path of [...reports, "/agents?source=claude", "/sessions/lotr-session-001",
    "/sessions/lotr-review-0?range=last14", "/repos/demo/middle-earth/one-ring-infra"]) assert.ok(paths.includes(path), path);
  const titles = new Set();
  const descriptions = new Set();
  const links = new Set();
  const documents = paths.filter(path => !path.startsWith("/agents?"));
  for (const path of documents) {
    const html = await crawl(path, "text/html");
    assert.match(html, /name="robots" content="index,follow"/);
    assert.ok(html.includes(`rel="canonical" href="${host}${path}"`), path);
    assert.match(html, /<h1[^>]*>[^<]+<\/h1>/);
    assert.match(html, /connect-src 'none'/);
    for (const link of html.matchAll(/<a [^>]*href="([^"]+)"/g)) links.add(link[1]);
    titles.add(html.match(/<title>(.+?)<\/title>/)[1]);
    descriptions.add(html.match(/name="description" content="([^"]+)"/)[1]);
  }
  assert.deepEqual(links, new Set(paths));
  assert.equal(titles.size, documents.length);
  assert.equal(descriptions.size, documents.length);
  console.log(`Crawled ${documents.length} static documents and ${paths.length} sitemap entries`);
  browser = await launchBrowser();
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 940 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin === origin && !url.pathname.startsWith("/api/")) return route.continue();
      errors.push(url.href);
      return route.abort();
    });
    if (width === 1440) {
      for (const path of paths) {
        await page.goto(origin + path);
        await page.locator(".demo-note").waitFor();
        if (path.startsWith("/sessions/")) await page.locator("h2[title]").first().waitFor();
        assert.equal(page.url(), origin + path);
        await checkHead(page);
      }
      assert.deepEqual(errors, []);
      console.log("Rendered every sitemap URL with its own canonical");
    }
    for (const [path, expected] of Object.entries({
      "": "26.9M", "#by-agent": "Show total", capacity: "14% left", agents: "38% left",
      "agents?source=claude": "Claude Code", "commands": "one-ring-infra", repos: "one-ring-infra",
      "repos/demo/middle-earth/one-ring-infra": "$75.15", models: "gpt-6.3-astra",
      sessions: "one-ring-infra", "sessions/lotr-session-001": "$47.17",
      efficiency: "Large tool results", "cost-lab": "Simulator", rtk: "Eligible commands",
      "agent-friction": "one-ring-infra", insights: "Diagnostics", settings: "Demo settings are read-only",
    })) {
      await page.goto(origin + "/" + path);
      await page.locator(".demo-note").waitFor();
      await page.getByText(expected, { exact: false }).first().waitFor({ state: "attached" });
      await checkHead(page);
      if (!path) {
        await page.getByRole("button", { name: /Run on your machine/ }).click();
        await page.locator(".demo-install code").getByText("npx repospend").waitFor();
        assert.equal(await page.locator(".review-evidence button").count(),0);
        await page.getByText("Review affected sessions").first().click();
        const evidence = page.locator(".review-evidence button");
        await evidence.first().waitFor();
        assert.ok(await evidence.count() <= 10);
        await evidence.first().click();
        await page.waitForURL("**/sessions/**");
        await page.goto(origin + "/");
        const journeys = page.getByRole("navigation", { name: "Demo journeys" });
        for (const [name, result] of [[/Trace a repo/, "$75.15"], [/Compare rates/, "Simulator"], [/Check resets/, "14% left"]]) {
          await journeys.getByText(name).click();
          await page.getByText(result).first().waitFor();
          await page.goto(origin + "/");
        }
        await journeys.getByText(/Weekly report/).click();
        await page.getByText("Preview weekly report").waitFor();
      }
      if (path === "settings") {
        await page.getByRole("tab", { name: "Privacy" }).click();
        await page.getByText("Demo privacy").waitFor();
        assert.equal(await page.getByText(/Local scan complete|Enable Cursor in Data Sources/).count(), 0);
      }
      if (path.startsWith("repos/") && width === 1440) {
        await page.reload();
        await page.getByText("$75.15").first().waitFor();
        await page.getByRole("button", { name: "Cost lab", exact: true }).click();
        await page.getByText(/Replays sample usage/).waitFor();
        await checkHead(page);
        await page.getByText("$75.15").first().waitFor();
        await page.goBack();
        await page.waitForURL("**/repos/**");
        await checkHead(page);
        await page.goBack();
        await page.waitForURL("**/repos");
        await page.getByText("one-ring-infra").filter({ visible: true }).first().waitFor();
      }
      if (path === "cost-lab") {
        await page.locator(".sim-row").nth(2).waitFor();
        await page.getByRole("button", {name:"Weekly changes", exact:true}).click();
        await page.getByText("Preview weekly report").click();
        const preview = await page.locator(".week-preview pre").innerText();
        assert.match(preview, /fictional demo/);
        const [download] = await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"Download Markdown"}).click()]);
        assert.equal(fs.readFileSync(await download.path(),"utf8"),await page.locator(".week-preview pre").textContent());
        if (process.env.E2E_ARTIFACTS) await page.screenshot({path:process.env.E2E_ARTIFACTS+"/weekly-"+width+".png",fullPage:true,timeout:30000});
        assert.doesNotMatch(preview, /one-ring-infra|lotr-session|middle-earth/);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await page.getByRole("button", {name:"Simulator", exact:true}).click();
        await page.getByRole("button", { name: "Remove Gemini 4 Neon", exact: true }).click();
        await page.getByRole("combobox", { name: /Add model/ }).fill("GPT-6.2 Sol");
        await page.getByRole("option", { name: /GPT-6\.2 Sol/ }).first().click();
        await page.locator(".sim-row").filter({hasText:"GPT-6.2 Sol"}).first().waitFor();
      }
      if (path === "capacity") assert.equal(await page.getByText("Refresh provider usage").count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), path);
      assert.deepEqual(errors, [], path);
      console.log(width, path || "overview", "passed");
    }
    await page.goto(origin + "/?range=custom&from=2020-01-01&to=2020-01-02");
    await page.getByText("No sample sessions match these filters.").waitFor();
    await checkHead(page);
    await page.getByText("Reset demo filters").click();
    await page.getByText(/26.9M/).first().waitFor();
    assert.deepEqual(errors, []);
    await checkHead(page);
    for (const query of ["source=bogus", "range=custom&from=bogus", "range=custom&to=2026-02-30"]) {
      await page.goto(origin + "/agents?" + query);
      await page.locator(".demo-note").waitFor();
      assert.equal(await page.locator('meta[name="robots"]').getAttribute("content"), "noindex,follow");
      assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"), host + "/agents");
    }
    const oldSession = origin + "/sessions/lotr-review-0?range=last7";
    await page.goto(oldSession);
    for (const refresh of [false, true]) {
      if (refresh) await page.reload();
      await page.locator(".demo-note").waitFor();
      assert.equal(page.url(), oldSession);
      await checkHead(page);
    }
    await page.goto(origin + "/repos/demo/middle-earth/one-ring-infra?repo=bogus");
    await page.getByRole("button", { name: /^Filters/ }).click();
    assert.equal(await page.locator(".focus-filters").getByText("bogus", { exact: true }).count(), 0);
    await page.goBack();
    await page.locator(".demo-note").waitFor();
    assert.equal(page.url(), oldSession);
    await checkHead(page);
    await page.getByRole("link", { name: "Reset demo filters" }).click();
    await page.locator(".demo-note").waitFor();
    await checkHead(page);
    for (const path of ["/missing", "/agents/missing", "/sessions/unknown", "/repos/missing"]) {
      await page.goto(origin + path);
      await page.getByRole("heading", { name: "Demo page not found" }).waitFor();
      assert.equal(page.url(), origin + path);
      await checkHead(page, false);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
