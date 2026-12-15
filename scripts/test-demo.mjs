// Smoke-test the actual static export, with no RepoSpend API or network fallback.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium } from "playwright";

const root = new URL("../apps/web/demo-dist/", import.meta.url);
const server = createServer(async (request, reply) => {
  const path = new URL(request.url, "http://localhost").pathname;
  const file = /^\/(assets\/[\w.-]+|favicon.svg)$/.test(path) ? path.slice(1) : "index.html";
  try {
    const body = await readFile(new URL(file, root));
    reply.setHeader("Content-Type", { html: "text/html", svg: "image/svg+xml", css: "text/css", js: "text/javascript" }[file.split(".").pop()]);
    reply.end(body);
  } catch {
    reply.writeHead(404).end();
  }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;
let browser;
try {
  browser = await chromium.launch();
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
    for (const [path, expected] of Object.entries({
      "": "26.9M", "#by-agent": "Show total", capacity: "14% left", agents: "38% left",
      "agents?source=claude": "Claude Code", repos: "one-ring-infra",
      "repos/demo/middle-earth/one-ring-infra": "$75.15", models: "gpt-6.3-astra",
      sessions: "one-ring-infra", "sessions/lotr-session-001": "$47.17",
      efficiency: "Large tool results", "cost-lab": "Simulator", rtk: "Eligible commands",
      "agent-friction": "one-ring-infra", insights: "Diagnostics", settings: "Demo settings are read-only",
    })) {
      await page.goto(origin + "/" + path);
      await page.locator(".demo-note").waitFor();
      await page.getByText(expected, { exact: false }).first().waitFor({ state: "attached" });
      if (!path) {
        await page.getByRole("button", { name: /Run on your machine/ }).click();
        await page.locator(".demo-install code").getByText("npx repospend").waitFor();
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
        await page.getByText(/Replays sample requests/).waitFor();
        await page.getByText("$75.15").first().waitFor();
        await page.goBack();
        await page.waitForURL("**/repos/**");
        await page.goBack();
        await page.waitForURL("**/repos");
        await page.getByText("one-ring-infra").filter({ visible: true }).first().waitFor();
      }
      if (path === "cost-lab") {
        await page.locator(".sim-row").nth(2).waitFor();
        const picker = page.getByRole("combobox", { name: "As if it ran on" });
        await picker.fill("gpt-6.2-sol");
        await picker.press("Enter");
        await page.locator(".sim-row").filter({hasText:"gpt-6.2-sol"}).first().waitFor();
      }
      if (path === "capacity") assert.equal(await page.getByText("Refresh provider usage").count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), path);
      assert.deepEqual(errors, [], path);
      console.log(width, path || "overview", "passed");
    }
    await page.goto(origin + "/?range=custom&from=2020-01-01&to=2020-01-02");
    await page.getByText("No sample sessions match these filters.").waitFor();
    await page.getByText("Reset demo filters").click();
    await page.getByText(/26.9M/).first().waitFor();
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser?.close();
  server.close();
}
