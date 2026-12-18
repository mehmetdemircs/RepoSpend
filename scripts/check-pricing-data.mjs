#!/usr/bin/env node
// Checks docs/pricing-data.json, the reviewed public pricing dataset shared with the RepoSpend website.
//   node scripts/check-pricing-data.mjs                 consistency and drift-parser self-check (offline; CI on every push)
//   node scripts/check-pricing-data.mjs --freshness     also fail when the review is stale, a dated change took
//                                                      effect after the review, or a promotion recheck is due
//   node scripts/check-pricing-data.mjs --drift         also read public provider pricing pages and fail on model
//                                                      coding-model ids missing from packages/core/src/pricing.ts;
//                                                      an unreadable page or one with no model ids also fails
//   --today YYYY-MM-DD overrides the clock; --web <file> compares the website copy (default: sibling checkout).
// Reads only. Never writes files and never sends usage data anywhere.
/* global fetch, AbortSignal */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const datasetPath = path.join(root, "docs/pricing-data.json");
const data = JSON.parse(fs.readFileSync(datasetPath, "utf8"));
const errors = [];
const notes = [];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const RATE_KEYS = new Set(["input", "cacheRead", "cacheWrite", "cacheWrite5m", "cacheWrite1h", "cacheWrite30m", "cacheWrite12h", "output"]);
const nextDay = (day) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

function checkRates(rates, label) {
  if (!rates || typeof rates !== "object") return errors.push(`${label}: missing rates`);
  for (const [key, value] of Object.entries(rates)) {
    if (!RATE_KEYS.has(key)) errors.push(`${label}: unknown rate key ${key}`);
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) errors.push(`${label}: ${key} must be a non-negative number`);
  }
  for (const key of ["input", "output"]) if (!(rates[key] > 0)) errors.push(`${label}: ${key} must be positive`);
}

function checkConsistency() {
  if (!DAY.test(data.reviewedAt ?? "")) errors.push("reviewedAt must be YYYY-MM-DD");
  if (!data.version?.startsWith(data.reviewedAt)) errors.push("version must start with reviewedAt");
  if (!(data.maxAgeDays > 0)) errors.push("maxAgeDays must be positive");
  const seen = new Set();
  for (const model of data.models ?? []) {
    const key = `${model.surface}:${model.id}`;
    if (seen.has(key)) errors.push(`${key}: duplicate model`);
    seen.add(key);
    if (!["api", "github-copilot"].includes(model.surface)) errors.push(`${key}: unknown surface`);
    if (!model.sources?.length || model.sources.some((url) => !url.startsWith("https://"))) errors.push(`${key}: needs https sources`);
    const periods = model.periods ?? [];
    if (!periods.length) errors.push(`${key}: needs at least one period`);
    periods.forEach((period, index) => {
      const label = `${key} period ${index + 1}`;
      for (const edge of ["from", "to"]) if (period[edge] !== null && !DAY.test(period[edge] ?? "")) errors.push(`${label}: ${edge} must be YYYY-MM-DD or null`);
      if (period.from === null && index > 0) errors.push(`${label}: only the first period may have an open start`);
      if (period.to === null && index < periods.length - 1) errors.push(`${label}: only the last period may have an open end`);
      if (period.from && period.to && period.from > period.to) errors.push(`${label}: from is after to`);
      if (index > 0 && periods[index - 1].to && period.from !== nextDay(periods[index - 1].to)) errors.push(`${label}: must start the day after the previous period ends`);
      checkRates(period.rates, label);
      if (period.longContext) {
        checkRates(period.longContext, `${label} longContext`);
        if (!(model.contextThreshold > 0)) errors.push(`${label}: longContext needs contextThreshold`);
      }
    });
  }
  for (const workload of data.workloads ?? []) {
    const model = data.models.find((candidate) => candidate.id === workload.model);
    if (!model) errors.push(`workload ${workload.id}: unknown model ${workload.model}`);
    else if (!model.periods.some((period) => (!period.from || workload.date >= period.from) && (!period.to || workload.date <= period.to))) errors.push(`workload ${workload.id}: date outside every period`);
    if (!(workload.expectedUsd >= 0) || !workload.requests?.length) errors.push(`workload ${workload.id}: needs requests and expectedUsd`);
  }
  for (const recheck of data.rechecks ?? []) if (!DAY.test(recheck.on ?? "") || !recheck.note) errors.push(`recheck ${recheck.id}: needs on and note`);
}

function checkFreshness(today) {
  const age = Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${data.reviewedAt}T00:00:00Z`)) / 86_400_000);
  if (age > data.maxAgeDays) errors.push(`pricing review is ${age} days old (limit ${data.maxAgeDays}); recheck primary sources and refresh reviewedAt`);
  for (const model of data.models) {
    for (const period of model.periods) {
      if (period.from && period.from > data.reviewedAt && period.from <= today) errors.push(`${model.id}: dated change from ${period.from} is now in effect; release a refreshed default snapshot`);
    }
  }
  for (const recheck of data.rechecks ?? []) if (recheck.on <= today) errors.push(`recheck due since ${recheck.on}: ${recheck.note}`);
}

function checkWebCopy() {
  const webPath = option("--web") ?? path.resolve(root, "../RepoSpendWeb/tests/fixtures/pricing-data.json");
  if (!fs.existsSync(webPath)) return notes.push(`website copy not found at ${webPath}; skipped cross-repository comparison`);
  const web = fs.readFileSync(webPath, "utf8");
  if (web !== fs.readFileSync(datasetPath, "utf8")) errors.push(`website copy differs from docs/pricing-data.json: ${webPath}`);
  else notes.push("website copy matches");
}

// Public pricing pages read for drift. Ids older than the floor are legacy and ignored.
const DRIFT_PAGES = [
  { url: "https://developers.openai.com/api/docs/pricing.md", pattern: /\bgpt-(\d+)(?:\.\d+)?(?:-[a-z]+)*\b/g, floor: 6 },
  { url: "https://platform.claude.com/docs/en/about-claude/pricing.md", pattern: /\bClaude (?:Fable|Mythos|Opus|Sonnet|Haiku) (\d+)(?:\.\d+)?\b/g, floor: 5, toId: (match) => match.toLowerCase().replace(/ /g, "-").replace(".", "-") },
  // Google model ids are written in backticks; bare matches also hit anchor slugs (gemini-31-pro, gemini-4-caching-pricing-changes).
  // Unnumbered ids (gemini-helium) have no version to compare with the floor, so they are always current.
  { url: "https://aistudio.google.com/docs/pricing", pattern: /`gemini-(\d+|[a-z]+)(?:[.-][a-z0-9]+)*`/g, floor: 4, toId: (match) => match.slice(1, -1) },
];
// Verified non-coding specialist editions (pricing pages read 2026-12-12): OpenAI Trusted Access Cyber (Daybreak) and
// Life Sciences (Rosalind), Legal (-law) and Healthcare configurations; Gemini real-time audio (Live), translation,
// speech and image models. Unnumbered Google specialists (page read 2026-12-18): Decision (evaluation), Embedding,
// Omni (video generation), Robotics ER and Nano Banana (image). Coding agents do not use these, so they need no bundled
// card. Any other new id still fails.
const NON_CODING_EDITION = /-(?:healthcare|law|cyber)(?:-preview)?$|(?:^|-)rosalind(?:-|$)|-(?:live|translate|tts|image|transcribe)(?:-|$)|^gemini-(?:decision|embedding|omni|robotics|nano-banana)(?:-|$)/;

/** Model ids at or above the page floor (`seen`) and those without a bundled card (`missing`). */
function driftIds(page, text, known) {
  let seen = 0;
  const missing = new Set();
  for (const match of text.matchAll(page.pattern)) {
    if (/^\d/.test(match[1]) && Number(match[1]) < page.floor) continue;
    const id = page.toId ? page.toId(match[0]) : match[0].toLowerCase();
    if (NON_CODING_EDITION.test(id)) continue;
    seen += 1;
    if (!known.has(id)) missing.add(id);
  }
  return { seen, missing: [...missing].sort() };
}

// Offline positive control: unseen coding models, including named variants of known ones, must be reported.
function driftSelfCheck() {
  const known = new Set(["gpt-6.3-astra", "claude-opus-5-5", "gemini-4-neon", "gemini-helium"]);
  const cases = [
    [0, "gpt-6.3-astra gpt-6.4-astra gpt-6.3-astra-codex gpt-7-nova gpt-6.3-astra-healthcare gpt-6.2-astra-law gpt-6-cyber gpt-6-rosalind gpt-4.1", ["gpt-6.3-astra-codex", "gpt-6.4-astra", "gpt-7-nova"]],
    [1, "Claude Opus 5.5, Claude Opus 5.6, Claude Mythos 6 and Claude Haiku 4.5", ["claude-mythos-6", "claude-opus-5-6"]],
    [2, "`gemini-4-neon` `gemini-4.1-argon` `gemini-5-pro` `gemini-4-live` `gemini-4-live-translate` #gemini-31-pro gemini-4-caching-pricing-changes", ["gemini-4.1-argon", "gemini-5-pro"]],
    // Unnumbered ids: new names and variants of known ones are reported; legacy numbered ids and specialists are not.
    [2, "`gemini-helium` `gemini-helium-lite` `gemini-xenon` `gemini-3.8-flash` `gemini-decision-1` `gemini-embedding-2` `gemini-omni-1.2-flash` `gemini-robotics-er-2-preview` `gemini-nano-banana-3` `gemini-live-duplex-1` gemini-krypton", ["gemini-helium-lite", "gemini-xenon"]],
  ];
  for (const [index, text, expected] of cases) {
    const result = driftIds(DRIFT_PAGES[index], text, known);
    if (JSON.stringify(result.missing) !== JSON.stringify(expected)) errors.push(`drift self-check ${DRIFT_PAGES[index].url}: expected ${expected.join(", ")}, got ${result.missing.join(", ")}`);
  }
  if (driftIds(DRIFT_PAGES[0], "pricing moved", known).seen !== 0) errors.push("drift self-check: empty page must report no ids");
}

async function checkDrift() {
  const known = new Set([...fs.readFileSync(path.join(root, "packages/core/src/pricing.ts"), "utf8").matchAll(/^\s+"([a-z0-9.-]+)": \{/gm)].map((match) => match[1]));
  for (const page of DRIFT_PAGES) {
    let text;
    try {
      const response = await fetch(page.url, { headers: { "user-agent": "repospend-pricing-check" }, signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      text = await response.text();
    } catch (error) {
      // An unreadable page is not "no drift".
      errors.push(`drift: could not read ${page.url} (${error.message})`);
      continue;
    }
    const { seen, missing } = driftIds(page, text, known);
    if (!seen) errors.push(`drift: ${page.url} lists no current model ids; the page or its format changed`);
    else if (missing.length) errors.push(`drift: ${page.url} lists models without a bundled card: ${missing.join(", ")}`);
    else notes.push(`drift: ${page.url} lists ${seen} current model ids, all with bundled cards`);
  }
}

checkConsistency();
driftSelfCheck();
checkWebCopy();
const today = option("--today") ?? new Date().toISOString().slice(0, 10);
if (flag("--freshness")) checkFreshness(today);
if (flag("--drift")) await checkDrift();
for (const note of notes) console.log(`note: ${note}`);
if (errors.length) {
  for (const error of errors) console.error(`error: ${error}`);
  process.exit(1);
}
console.log(`pricing data ${data.version}: ${data.models.length} models, ${data.workloads.length} golden workloads OK`);
