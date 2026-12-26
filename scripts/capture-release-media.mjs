// Use only the static fictional build. No local dashboard or provider access.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import gifenc from "gifenc";
import { startDemo, launchBrowser } from "./demo-preview.mjs";

const { version } = JSON.parse(await fs.readFile("package.json", "utf8"));
const output = path.resolve(process.env.REPOSPEND_MEDIA_DIR ?? `marketing/v${version}`);
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.mkdir(output);
const { server, origin } = await startDemo();
let browser;
const errors = [];
try {
  browser = await launchBrowser();
  const page = await open(2048, 1152, 1.25);
  await visit(page, "/");
  await page.getByText(`v${version} · demo`).waitFor();
  await shot(page, "dashboard-overview", "$182.86");
  await page.getByRole("button", { name: "Split by agent" }).click();
  await page.locator(".timeline-chart-panel .recharts-bar-rectangle path").first().waitFor();
  await shot(page, "usage-by-agent", "Show total");
  await page.getByRole("button", { name: /Weekly report/ }).click();
  await page.getByText("Preview weekly report").click();
  await shot(page, "weekly-report", "weekly report · fictional demo");
  await visit(page, "/cost-lab");
  for (const model of ["GPT-6.3 Astra", "Claude Opus 5.6", "Gemini 4 Neon"]) {
    await page.locator(".sim-row").filter({ hasText: model }).getByText("140 of 140 requests").waitFor();
  }
  await shot(page, "cost-lab", "$101.66");
  await page.getByText("Value Index", { exact: true }).first().click();
  await shot(page, "value-index", "59.6");
  for (const [name, route, result] of [
    ["capacity", "/capacity", "14% left"],
    ["agents", "/agents", "38% left"],
    ["efficiency", "/efficiency", "Large tool results"],
    ["repos-view", "/repos", "one-ring-infra"],
    ["repo-detail", "/repos/demo/middle-earth/one-ring-infra", "$75.15"],
    ["models-view", "/models", "gpt-6.3-astra"],
    ["sessions-view", "/sessions", "one-ring-infra"],
    ["session-detail", "/sessions/lotr-session-001", "$47.17"],
    ["agent-friction", "/agent-friction", "one-ring-infra"],
  ]) {
    await visit(page, route);
    await shot(page, name, result);
  }
  const mobile = await open(390, 844, 2);
  await visit(mobile, "/");
  await shot(mobile, "mobile", "26.9M");
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await server.close();
}

async function open(width, height, deviceScaleFactor) {
  const page = await browser.newPage({
    viewport: { width, height }, deviceScaleFactor, locale: "en-US", timezoneId: "UTC",
    colorScheme: "dark", reducedMotion: "reduce", serviceWorkers: "block",
  });
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith("/api/")) return route.continue();
    errors.push(url.href);
    return route.abort();
  });
  return page;
}

async function visit(page, route) {
  await page.goto(origin + route, { waitUntil: "networkidle" });
  await page.locator(".demo-note").getByText(/Fictional usage and quotas/).waitFor();
}

async function shot(page, name, result) {
  await page.getByText(result).filter({ visible: true }).first().waitFor();
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  const body = await page.innerText("body");
  assert.doesNotMatch(body, /\/Users\/|\/home\/|Something went wrong/);
  const png = await page.screenshot({ animations: "disabled" });
  const { width, height, size } = await sharp(png).png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(path.join(output, name + ".png"));
  assert.deepEqual([width, height], name === "mobile" ? [780, 1688] : [2560, 1440]);
  console.log(name, width, height, size, result);
}

const encoder = gifenc.GIFEncoder();
for (const name of ["dashboard-overview", "repo-detail", "session-detail", "cost-lab", "capacity", "weekly-report"]) {
  const data = await sharp(path.join(output, name + ".png")).resize(1600).ensureAlpha().raw().toBuffer();
  const palette = gifenc.quantize(data, 256, { format: "rgba4444" });
  encoder.writeFrame(gifenc.applyPalette(data, palette, "rgba4444"), 1600, 900, { palette, delay: 3200 });
}
encoder.finish();
await fs.writeFile(path.join(output, "overview-sessions-tour.gif"), encoder.bytesView());
console.log("Saved tour and stills to", output);
