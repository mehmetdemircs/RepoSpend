#!/usr/bin/env node
// Checks docs/pricing-data.json, the reviewed public pricing dataset shared with the RepoSpend website.
//   node scripts/check-pricing-data.mjs                 consistency and drift-parser self-check (offline; CI on every push)
//   node scripts/check-pricing-data.mjs --freshness     also fail when the review is stale or a promotion recheck is
//                                                      due; dated changes apply by themselves and are only noted
//   node scripts/check-pricing-data.mjs --drift         also read public provider pricing pages and fail on model
//                                                      coding-model ids missing from packages/core/src/pricing.ts, or
//                                                      on Standard rates that differ from the dataset period in effect;
//                                                      an unreadable page or one with no ids or rates also fails, while
//                                                      a single ambiguous price or an unlisted model is only noted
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
      if (period.from && period.from > data.reviewedAt && period.from <= today) notes.push(`${model.id}: dated change from ${period.from} is in effect and applied automatically; confirm it at the next review`);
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
const claudeId = (name) => name.toLowerCase().replace(/ /g, "-").replace(".", "-");
const DRIFT_PAGES = [
  { url: "https://developers.openai.com/api/docs/pricing.md", pattern: /\bgpt-(\d+)(?:\.\d+)?(?:-[a-z]+)*\b/g, floor: 6, rates: (text) => tableRates(section(text, "### Standard pricing data"), (name) => name) },
  { url: "https://platform.claude.com/docs/en/about-claude/pricing.md", pattern: /\bClaude (?:Fable|Mythos|Opus|Sonnet|Haiku) (\d+)(?:\.\d+)?\b/g, floor: 5, toId: claudeId, rates: (text) => tableRates(section(text, "## Model pricing"), claudeId) },
  // Google model ids are written in backticks; bare matches also hit anchor slugs (gemini-31-pro, gemini-4-caching-pricing-changes).
  // Unnumbered ids (gemini-helium) have no version to compare with the floor, so they are always current.
  { url: "https://aistudio.google.com/docs/pricing", pattern: /`gemini-(\d+|[a-z]+)(?:[.-][a-z0-9]+)*`/g, floor: 4, toId: (match) => match.slice(1, -1), rates: geminiRates },
  // Rates only: Copilot also lists models RepoSpend prices from the direct API, so its ids are not checked for missing cards.
  { url: "https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing.md", surface: "github-copilot", rates: (text) => tableRates(text, (name) => (name === "GPT-5.6 Sol" ? "gpt-5.6-sol-copilot" : name.toLowerCase().replace(/ /g, "-"))) },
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

const RATE_COLUMNS = {
  "input": "input", "base input tokens": "input", "output": "output", "output tokens": "output",
  "cached input": "cacheRead", "cache hits and refreshes": "cacheRead", "cache write": "cacheWrite",
  "5m cache writes": "cacheWrite5m", "1h cache writes": "cacheWrite1h", "30m write": "cacheWrite30m", "12h write": "cacheWrite12h",
};

/** Text from a heading to the next heading of any level, so Batch, Fast and Flex tables are never read. */
function section(text, heading) {
  const start = text.indexOf(`${heading}\n`);
  if (start < 0) return "";
  const body = text.slice(start + heading.length);
  const end = body.search(/\n#{1,6} /);
  return end < 0 ? body : body.slice(0, end);
}

/** A lone dollar price; undefined for "no rate" cells and null when the cell holds anything else (several prices, tiers, text). */
function priceCell(cell) {
  const text = cell.replace(/<sup>.*?<\/sup>/g, "").replace(/\s*\/ MTok$/, "").trim();
  if (/^(?:-|–|—|)$/.test(text)) return undefined;
  const price = text.match(/^\$(\d+(?:\.\d+)?)$/);
  return price ? Number(price[1]) : null;
}

/** Markdown tables with a Model column and known price headings: Map of id to { rates, longContext }. */
function tableRates(text, toId) {
  const found = new Map();
  let columns;
  for (const line of text.split("\n")) {
    if (!line.trim().startsWith("|")) { columns = undefined; continue; }
    const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
    if (!columns) {
      columns = cells.map((cell) => {
        const long = /^long context /i.test(cell);
        return { key: RATE_COLUMNS[cell.toLowerCase().replace(/^(?:short|long) context /, "")], long, name: cell.toLowerCase() };
      });
      continue;
    }
    if (columns[0].name !== "model" || !cells[0] || /^:?-+:?$/.test(cells[0])) continue;
    const id = toId(cells[0].replace(/\s*[([].*$/, ""));
    const longRow = /\bover 1/.test(cells[0]) || cells[columns.findIndex((column) => column.name === "tier")] === "Long context";
    const entry = found.get(id) ?? { rates: {}, longContext: {} };
    columns.forEach(({ key, long }, index) => {
      const price = key ? priceCell(cells[index] ?? "") : undefined;
      if (price !== undefined) entry[long || longRow ? "longContext" : "rates"][key] = price;
    });
    found.set(id, entry);
  }
  return found;
}

/** Google embeds its page as escaped markup: read the paid cell of each model's Standard table. */
function geminiRates(html) {
  const text = html.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const found = new Map();
  const headings = [...text.matchAll(/\*\[`(gemini-[a-z0-9.-]+)`\]/g)];
  headings.forEach((heading, index) => {
    const body = text.slice(heading.index, headings[index + 1]?.index ?? text.length);
    const standard = body.match(/\nStandard\n\s*(<table>[\s\S]*?<\/table>)/)?.[1];
    if (!standard) return;
    const rates = {};
    for (const row of standard.split("<tr>")) {
      const cells = [...row.matchAll(/<t[hd]>([\s\S]*?)<\/t[hd]>/g)].map((cell) => cell[1].trim());
      const key = /^Input price/.test(cells[0]) ? "input" : /^Output price/.test(cells[0]) ? "output" : /^Context caching price/.test(cells[0]) ? "cacheRead" : undefined;
      if (!key) continue;
      // Storage prices or several modalities in one cell are ambiguous, never guessed.
      const prices = cells.at(-1).match(/\$\d+(?:\.\d+)?/g) ?? [];
      rates[key] = prices.length === 1 && cells.at(-1).startsWith("$") ? Number(prices[0].slice(1)) : null;
    }
    found.set(heading[1], { rates, longContext: {} });
  });
  return found;
}

/** Compares published Standard rates with the dataset period in effect on `today`. */
function rateDrift(page, text, models, today) {
  const published = page.rates(text);
  const drift = [];
  const unclear = [];
  let compared = 0;
  for (const model of models) {
    const entry = published.get(model.id);
    if (!entry) { unclear.push(`${model.id} is not listed`); continue; }
    const period = model.periods.find((candidate) => (!candidate.from || candidate.from <= today) && (!candidate.to || candidate.to >= today));
    for (const tier of ["rates", "longContext"]) {
      for (const key of new Set([...Object.keys(period?.[tier] ?? {}), ...Object.keys(entry[tier])])) {
        const label = `${model.id} ${tier === "rates" ? "" : "long-context "}${key}`;
        const [ours, theirs] = [period?.[tier]?.[key], entry[tier][key]];
        if (typeof theirs !== "number") unclear.push(`${label} could not be read`);
        else {
          compared += 1;
          if (ours !== theirs) drift.push(`${label} is $${theirs}, dataset has ${ours === undefined ? "none" : `$${ours}`}`);
        }
      }
    }
  }
  return { compared, drift, unclear };
}

/** Dataset models a page should list. */
const pageModels = (page) => data.models.filter((model) => (page.surface ? model.surface === page.surface : model.surface === "api" && model.sources.some((url) => url.startsWith(new URL(page.url).origin))));

// Offline positive control: unseen coding models, including named variants of known ones, must be reported.
function driftSelfCheck() {
  const known = new Set(["gpt-6.3-astra", "claude-opus-5-6", "gemini-4-neon", "gemini-helium"]);
  const cases = [
    [0, "gpt-6.3-astra gpt-6.4-astra gpt-6.3-astra-codex gpt-7-nova gpt-6.3-astra-healthcare gpt-6.2-astra-law gpt-6-cyber gpt-6-rosalind gpt-4.1", ["gpt-6.3-astra-codex", "gpt-6.4-astra", "gpt-7-nova"]],
    [1, "Claude Opus 5.6, Claude Opus 5.7, Claude Mythos 6 and Claude Haiku 4.5", ["claude-mythos-6", "claude-opus-5-7"]],
    [2, "`gemini-4-neon` `gemini-4.1-argon` `gemini-5-pro` `gemini-4-live` `gemini-4-live-translate` #gemini-31-pro gemini-4-caching-pricing-changes", ["gemini-4.1-argon", "gemini-5-pro"]],
    // Unnumbered ids: new names and variants of known ones are reported; legacy numbered ids and specialists are not.
    [2, "`gemini-helium` `gemini-helium-lite` `gemini-xenon` `gemini-3.8-flash` `gemini-decision-1` `gemini-embedding-2` `gemini-omni-1.2-flash` `gemini-robotics-er-2-preview` `gemini-nano-banana-3` `gemini-live-duplex-1` gemini-krypton", ["gemini-helium-lite", "gemini-xenon"]],
  ];
  for (const [index, text, expected] of cases) {
    const result = driftIds(DRIFT_PAGES[index], text, known);
    if (JSON.stringify(result.missing) !== JSON.stringify(expected)) errors.push(`drift self-check ${DRIFT_PAGES[index].url}: expected ${expected.join(", ")}, got ${result.missing.join(", ")}`);
  }
  if (driftIds(DRIFT_PAGES[0], "pricing moved", known).seen !== 0) errors.push("drift self-check: empty page must report no ids");

  // Rates: a changed price is drift; Batch tables, a period that has not started, and unreadable cells are not.
  const model = (id, rates, longContext) => ({ id, periods: [{ from: null, to: "2027-01-11", rates, ...(longContext ? { longContext } : {}) }, { from: "2027-01-12", to: null, rates: { ...rates, input: 99 } }] });
  const claudeHead = "| Model | Base input tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens |\n| :-- | :-- | :-- | :-- | :-- | :-- |\n";
  const claudeRow = (name, input, read) => `| ${name} | $${input} / MTok | $5 / MTok | $8 / MTok | ${read} | $20 / MTok |\n`;
  const opus = { input: 4, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8, output: 20 };
  const openAiPage = "### Standard pricing data\n\n| Model | Short context input | Short context output | Long context input | Long context output |\n| --- | --- | --- | --- | --- |\n| gpt-6.3-astra | $8.00 | $40.00 | $16.00 | $61.00 |\n\n### Batch pricing data\n\n| Model | Input | Output |\n| --- | --- | --- |\n| gpt-6.3-astra | $4.00 | $20.00 |\n";
  const geminiPage = "*[`gemini-4-neon`](/x)*\n\nStandard\n\n&lt;table&gt;&lt;tr&gt;&lt;th&gt;Input price&lt;/th&gt;&lt;th&gt;Not available&lt;/th&gt;&lt;th&gt;\n$3.50\n&lt;/th&gt;&lt;/tr&gt;&lt;tr&gt;&lt;td&gt;Output price&lt;/td&gt;&lt;td&gt;$15.00, prompts &amp;lt;= 200k $18.00&lt;/td&gt;&lt;/tr&gt;&lt;/table&gt;\n\nBatch\n\n&lt;table&gt;&lt;tr&gt;&lt;td&gt;Input price&lt;/td&gt;&lt;td&gt;$1.50&lt;/td&gt;&lt;/tr&gt;&lt;/table&gt;";
  const copilotPage = "| Model | Tier | Input | Output |\n| - | - | -: | -: |\n| | | | |\n| Grok 4.7[^promo] | Default | $2.00 | $6.00 |\n| Grok 4.7 | Long context | $4.00 | $13.00 |\n";
  const rateCases = [
    [1, `## Model pricing\n\n${claudeHead}${claudeRow("Claude Opus 5.6 ([limited availability](https://x))", 4, "$0.20 / MTok<sup>2</sup>")}\n### Batch\n\n${claudeHead}${claudeRow("Claude Opus 5.6", 2, "$0.10 / MTok")}`, model("claude-opus-5-6", opus), [], []],
    [1, `## Model pricing\n\n${claudeHead}${claudeRow("Claude Opus 5.6", 5, "from $0.20")}`, model("claude-opus-5-6", opus), ["claude-opus-5-6 input is $5, dataset has $4"], ["claude-opus-5-6 cacheRead could not be read"]],
    [0, openAiPage, model("gpt-6.3-astra", { input: 8, output: 40 }, { input: 16, output: 60 }), ["gpt-6.3-astra long-context output is $61, dataset has $60"], []],
    [2, geminiPage, model("gemini-4-neon", { input: 3, output: 15 }), ["gemini-4-neon input is $3.5, dataset has $3"], ["gemini-4-neon output could not be read"]],
    [3, copilotPage, model("grok-4.7", { input: 2, output: 6 }, { input: 4, output: 12 }), ["grok-4.7 long-context output is $13, dataset has $12"], []],
    [1, "pricing moved", model("claude-opus-5-6", opus), [], ["claude-opus-5-6 is not listed"]],
  ];
  for (const [index, text, entry, drift, unclear] of rateCases) {
    const result = rateDrift(DRIFT_PAGES[index], text, [entry], "2027-01-11");
    if (JSON.stringify([result.drift, result.unclear]) !== JSON.stringify([drift, unclear])) errors.push(`rate drift self-check ${DRIFT_PAGES[index].url}: got ${JSON.stringify(result)}`);
  }
}

async function checkDrift(today) {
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
    const rates = rateDrift(page, text, pageModels(page), today);
    if (!rates.compared) errors.push(`drift: no Standard rates could be read from ${page.url}; the page or its format changed`);
    else if (!rates.drift.length) notes.push(`drift: ${page.url} matches ${rates.compared} dataset rates`);
    for (const change of rates.drift) errors.push(`rate drift: ${change} (${page.url})`);
    for (const gap of rates.unclear) notes.push(`rate drift: ${gap} on ${page.url}`);
    if (!page.pattern) continue;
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
if (flag("--drift")) await checkDrift(today);
for (const note of notes) console.log(`note: ${note}`);
if (errors.length) {
  for (const error of errors) console.error(`error: ${error}`);
  process.exit(1);
}
console.log(`pricing data ${data.version}: ${data.models.length} models, ${data.workloads.length} golden workloads OK`);
