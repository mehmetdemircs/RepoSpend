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

const agentExamples = ["/agents?source=claude", "/agents?source=codex"];
const staticCopy = new Map();

async function checkMetadata(page, path, html) {
  const { titles, descriptions, social } = await page.evaluate(source => {
    const { head } = source ? new DOMParser().parseFromString(source, "text/html") : document;
    return {
      titles: Array.from(head.querySelectorAll("title"), tag => tag.textContent),
      descriptions: Array.from(head.querySelectorAll('meta[name="description"]'), tag => tag.content),
      social: Array.from(head.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"]'),
        tag => [tag.getAttribute("property") || tag.name, tag.content]),
    };
  }, html);
  assert.equal(titles.length, 1, path);
  assert.equal(descriptions.length, 1, path);
  const [title] = titles;
  const [description] = descriptions;
  const image = "https://repospend.com/og-image.png";
  const tags = Object.fromEntries(social);
  assert.equal(social.length, Object.keys(tags).length, path);
  assert.equal(tags["og:url"], host + path, path);
  assert.equal(tags["og:type"], "website", path);
  assert.equal(tags["og:image:width"], "1200", path);
  assert.equal(tags["og:image:height"], "588", path);
  assert.equal(tags["twitter:card"], "summary_large_image", path);
  for (const prefix of ["og", "twitter"]) {
    assert.equal(tags[prefix + ":title"], title, path);
    assert.equal(tags[prefix + ":description"], description, path);
    assert.equal(tags[prefix + ":image"], image, path);
    assert.ok(tags[prefix + ":image:alt"], path);
  }
  return { title, description };
}

async function checkHead(page, found = true) {
  const { pathname, search } = new URL(page.url());
  const agent = agentExamples.includes(pathname + search);
  const path = agent ? pathname : pathname + search;
  const robots = await page.locator('meta[name="robots"]').getAttribute("content");
  assert.equal(robots, found ? "index,follow" : "noindex,follow", page.url());
  const canonical = await page.locator('link[rel="canonical"]').evaluateAll(links => links.map(link => link.href));
  assert.deepEqual(canonical, found ? [host + path] : [], page.url());
  if (!found) {
    assert.equal(await page.locator('meta[property^="og:"], meta[name^="twitter:"]').count(), 0);
    return;
  }
  const copy = await checkMetadata(page, path);
  if (agent) assert.equal(copy.title, (search === "?source=claude" ? "Claude Code" : "Codex") + " usage: RepoSpend demo");
  else assert.deepEqual(copy, staticCopy.get(pathname), path);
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
  for (const path of [...reports, "/sessions/lotr-session-001",
    "/sessions/lotr-review-0?range=last14", "/repos/demo/middle-earth/one-ring-infra"]) assert.ok(paths.includes(path), path);
  const titles = new Set();
  const descriptions = new Set();
  const links = new Set();
  assert.ok(!paths.some(path => path.startsWith("/agents?")));
  browser = await launchBrowser();
  const parser = await browser.newPage();
  for (const path of paths) {
    const html = await crawl(path, "text/html");
    assert.match(html, /name="robots" content="index,follow"/);
    assert.ok(html.includes(`rel="canonical" href="${host}${path}"`), path);
    assert.match(html, /<h1[^>]*>[^<]+<\/h1>/);
    assert.match(html, /connect-src 'none'/);
    const hrefs = Array.from(html.matchAll(/<a [^>]*href="([^"]+)"/g), link => link[1]);
    for (const href of hrefs) links.add(href);
    if (path === "/repos/demo/middle-earth/one-ring-infra") {
      assert.deepEqual(hrefs.filter(href => href.startsWith("/sessions/")).sort(),
        ["/sessions/lotr-session-001", "/sessions/lotr-session-011", "/sessions/lotr-session-104"]);
    }
    if (path === "/repos/demo/middle-earth/gondor-api") assert.ok(hrefs.includes("/sessions/lotr-review-0?range=last14"));
    if (path === "/sessions/lotr-review-0?range=last14") assert.ok(hrefs.includes("/repos/demo/middle-earth/gondor-api"));
    const copy = await checkMetadata(parser, path, html);
    staticCopy.set(new URL(host + path).pathname, copy);
    assert.ok(copy.title.length > 0 && Array.from(copy.title).length <= 70, path);
    if (["/capacity", "/sessions/lotr-review-13", "/sessions/lotr-review-16"].includes(path))
      assert.ok(copy.description.length >= 100 && copy.description.length <= 160, path);
    titles.add(copy.title);
    descriptions.add(copy.description);
  }
  for (const path of agentExamples) {
    const html = await crawl(path, "text/html");
    assert.ok(html.includes(`rel="canonical" href="${host}/agents"`), path);
    assert.deepEqual(await checkMetadata(parser, "/agents", html), staticCopy.get("/agents"));
  }
  await parser.close();
  assert.deepEqual(links, new Set([...paths, ...agentExamples]));
  assert.equal(titles.size, paths.length);
  assert.equal(descriptions.size, paths.length);
  console.log(`Crawled ${paths.length} sitemap entries and both agent examples`);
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
      "agents?source=claude": "Claude Code", "agents?source=codex": "Codex", "commands": "one-ring-infra", repos: "one-ring-infra",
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
        await checkHead(page);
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
    await page.goto(origin + "/agent-friction?repo=mordor-ci");
    const reviewCost = page.locator(".mini-stat").filter({ hasText: "Cost under review" });
    await reviewCost.getByText("$32.12").waitFor();
    assert.equal(await reviewCost.locator(".mini-stat-label").textContent(), "Cost under review, current selection");
    assert.deepEqual(errors, []);
    for (const query of ["source=bogus", "range=custom&from=bogus", "range=custom&to=2026-02-30"]) {
      await page.goto(origin + "/agents?" + query);
      await page.locator(".demo-note").waitFor();
      assert.equal(await page.locator('meta[name="robots"]').getAttribute("content"), "noindex,follow");
      assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"), host + "/agents");
      assert.deepEqual(await checkMetadata(page, "/agents"), staticCopy.get("/agents"));
    }
    const repo = "/repos/demo/middle-earth/gondor-api";
    const last14 = "?range=last14";
    for (const range of ["", last14, "?range=last30", "?range=all", "?range=last24", "?range=custom&from=2026-12-01&to=2026-12-15"]) {
      for (const id of ["lotr-session-005", "lotr-review-0"]) {
        const session = "/sessions/" + id;
        const expected = (range !== "?range=last24" && range) || (id === "lotr-review-0" ? last14 : "");
        await page.goto(origin + repo + range);
        await page.locator(".demo-note").waitFor();
        await page.getByText("All sample sessions in gondor-api", { exact: true }).waitFor();
        const link = page.locator(`a[href^="${session}"]`);
        assert.equal(await link.getAttribute("href"), session + expected);
        await link.click();
        await page.locator(".demo-note").waitFor();
        await page.locator("h2[title]").first().waitFor({ timeout: 3500 });
        assert.equal(page.url(), origin + session + expected);
        await checkHead(page);
        await page.getByRole("link", { name: "View gondor-api repository" }).click();
        await page.locator(".demo-note").waitFor();
        assert.equal(page.url(), origin + repo + expected);
        await checkHead(page);
      }
    }
    await page.goto(origin + repo + "?range=last24");
    await page.getByRole("combobox", { name: "Date range" }).selectOption("custom");
    const custom = "?range=custom&from=2026-12-14&to=2026-12-15";
    const yesterday = "/sessions/lotr-session-013";
    await page.locator('a[href="' + yesterday + custom + '"]').click({ timeout: 4500 });
    await page.locator("h2[title]").first().waitFor({ timeout: 3500 });
    assert.equal(page.url(), origin + yesterday + custom);
    await page.getByRole("link", { name: "View gondor-api repository" }).click();
    await page.locator(".demo-note").waitFor();
    assert.equal(page.url(), origin + repo + custom);
    const oldSession = origin + "/sessions/lotr-review-0?range=last7";
    await page.goto(oldSession);
    for (const refresh of [false, true]) {
      if (refresh) await page.reload();
      await page.locator(".demo-note").waitFor();
      assert.equal(page.url(), oldSession);
      await checkHead(page);
    }
    await page.getByRole("link", { name: "View gondor-api repository" }).click();
    await page.locator(".demo-note").waitFor();
    assert.equal(page.url(), origin + repo);
    assert.equal(await page.getByRole("combobox", { name: "Date range" }).inputValue(), "last7");
    await page.goBack();
    await page.locator(".demo-note").waitFor();
    assert.equal(page.url(), oldSession);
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
