# Changelog

All notable changes to RepoSpend will be documented in this file.

## Unreleased

- Follow each sample repository to its sessions and back in the public demo, with or without JavaScript. The interactive demo keeps the selected dates when they include the session and flags links that open another date range.

- The Agent friction recommendation shows the cost of sessions to review in the repo it names. It used to add every repo's sessions. The total is labeled as covering the current selection, so it stays accurate when filters are on.
- Session rows on Agent friction keep their table structure for screen readers, with the title as the button. Closing the mobile menu with Escape returns focus to **Menu**.

## 0.4.2

- The static demo links directly from Overview to a sample repository, Cost lab, Capacity and the weekly report. The README uses versioned website images so the npm package no longer needs screenshot PNGs.

- Compressed Codex history (`.jsonl.zst`) is now read. Codex compresses older sessions, so their usage was missing or incomplete. Files are read in pieces, whatever their size, and a session with several copies, even renamed ones, counts once. The most complete copy wins, archived or not and whichever is newer, and keeps the title and details Codex stored. A copy that is damaged never replaces an intact one, even if it seems to hold more, and RepoSpend warns you. Without an intact copy, the readable part still counts and is marked incomplete. This needs Node 22.15 or later in the 22 line, or 23.8 or later. Older versions show a warning that says what to install.
- Once the page you opened has loaded, RepoSpend prepares Cost lab, including your model comparison, Efficiency and RTK for the same dates and filters, so they open without a wait. Reports you open always go first, including one still being prepared, and changing a filter stops work on the old one. It reads nothing outside your selection except the two weeks that **Weekly changes** compares. Results older than a minute stay visible, with their time, while they update. Unchanged Claude Code transcripts are no longer read again on every scan.
- **Capacity** is now checked when the dashboard opens and every minute while it's open, whichever page you're on. Before, only the Capacity page checked. It uses your signed-in Codex, Claude Code and Antigravity tools and requests no AI responses. The page shows your last readings at once and lets you refresh at any time, even during an automatic check. There is no 30-second wait. Several open tabs share one automatic check a minute. Each provider updates as soon as it answers and keeps its own **Last read** time, so one failure no longer holds back or redates the others.
- The **Cost lab** simulator shows results first. Each model you pick is one row with the recorded cost, the estimate, the difference and how many requests were compared. Change or remove it in place, or open its details. The rate choice and pricing details take less room.
- **Cost lab** opens with a current model you haven't used yet, instead of an old one. A dated or provider-prefixed ID counts as the same model. Search for up to three of the latest models, including GPT-6 Luna, by name. Your own usage is listed most used first, including older models. RepoSpend remembers your comparison. Models you priced yourself are offered too.
- Claude Code sessions that only ran commands such as `/usage` are labeled **Local commands only** and cost $0. They no longer count as missing usage. Sessions with a prompt, an unfinished command or no recorded usage still do.
- **Settings → Pricing** can count a model you run yourself, such as one served by Ollama, as $0. The choice covers that provider and model only. Blank or zero rates still mean the price is unknown.
- Claude Sonnet 4.5 and Sonnet 4 requests above 200K input tokens use the long-context rates Anthropic published for them: $6 input, $0.60 cache reads, $7.50 5-minute and $12 1-hour cache writes, and $22.50 output per million tokens, for the whole request. Smaller requests, Sonnet 4.6 and later, and GitHub Copilot are unchanged.
- **Last 7, 14 and 30 days** now cover exactly that many dates, today included. They used to include one extra day.
- CLI commands reject unknown options, invalid dates, unknown sources and unknown export formats with a message and exit code 1. Before, a typo such as `--form` was ignored and the report covered everything. Scripts that pass extra arguments need them removed.
- Add `repospend --version`, and `--help` on every command. An invalid `REPOSPEND_PORT` explains the problem.
- `by-day` and `by-hour` list results in time order instead of by cost. `doctor` prints each source warning.
- One unreadable Claude Code folder no longer hides the projects after it, and an impossible timestamp no longer loses the sessions around it.
- Smaller models without a published rate, such as `gpt-4.1-mini`, stay unpriced instead of using the larger model's rate.
- A setting of the wrong type in `~/.repospend/config.json` is ignored with a warning instead of breaking the scan. Saving settings then keeps the original as `config.json.bak`.
- Data Health says **No sessions** instead of 100% coverage when there is nothing to measure. Models no longer names a best model for cache reuse or reasoning when the value is 0.

- A shorter date range shows the same sessions and Data Health counts whether it was scanned on its own or taken from a longer scan. Copilot and Gemini CLI sessions stored in several files stay whole, a renamed Codex copy is compared with its original first, the Claude service tier is the one used in those dates, a Codex subagent keeps the app that started it, and files too damaged to date are counted by when they were last changed.
- A complete Codex transcript that was moved to the archive under another name now counts for its session. Archived sessions Codex no longer lists are still left out.
- A Codex session that switched provider or model is priced turn by turn, also when it recorded only running totals. Cost lab doesn't count those totals as request-level detail.
- **Cost lab** counts recorded requests and aggregates separately, such as "5 of 5 requests + 2 of 2 aggregates". An aggregate is a model or session total recorded without its separate requests, and it used to count as one request. Costs are unchanged.
- Counting a local model as $0 no longer removes the cost of turns a hosted provider served.
- The weekly report counts Claude Code sessions that only ran local commands, without calling their usage missing.
- Damaged transcript lines are reported by line number only, never with their text, and one unreadable Codex folder no longer hides the others.
- Leaving a page's dates or filters stops the scan and Git reads nobody is waiting for. A stopped scan no longer leaves private copies of local databases in the temporary folder.
- **Cost lab** keeps the models you picked, including ones from Value Index that are not in the recommended list. Text under the bars now says what the marker means.
- The $0 choice for a model you run yourself also replaces a paid rate matched from the model's name, and works however the provider's name is capitalized. **Settings → Pricing** now offers it in that case, also when a hosted provider ran the same model.
- CLI reports reject `--from` later than `--to` on the same day, and empty filters such as `--repo ""`, which used to report everything.
- The parse cache keeps one entry per transcript instead of one per change. It is rebuilt once after this update. A Claude Code line over 256 MB is skipped and reported instead of stopping that file.

## 0.4.1

- Claude Opus 5.6 and Sonnet 5.6 are priced at their published Standard rates, the same as 5.5. The Opus 5.6 fast-mode rate applies only on Anthropic-managed Google Cloud, which local records cannot confirm, so fast turns stay unpriced unless you add that rate in **Settings → Pricing**.
- Sessions that mix priced and unpriced requests keep their known cost. Overview, Sessions, Repos, Models, Agents, Cost lab, the CLI and exports show it as **Known $X** with the tokens or requests left out, never as $0 or as a complete total. Medians and averages use fully priced sessions only. JSON and CSV exports add `unpricedTokens`.
- **Weekly changes** and its Markdown report show how each driver's requests were priced in both weeks, including inherited rates. A change with missing prices or usage reads **Not comparable** instead of a misleading difference. Sessions or Codex turns that record only a token total count as unpriced usage on the day they ran.
- The What-if simulator shows how the recorded and target requests are priced and lists its assumptions. When the target has no rate for a recorded cache lifetime, it names the rate used instead.
- Bundled rates follow published dated changes on their start date, starting with the January 12, 2027 Gemini 4 cache-write charge on the direct API. GitHub Copilot requests and rates you saved are unaffected. **Settings → Pricing** and `repospend doctor` say when the installed rates are overdue for review.
- **Value Index** uses the December 22, 2026 benchmark snapshot (Intelligence Index v5.1): 76 configurations across 23 models, now with Claude Opus 5.6 and Sonnet 5.6. Scores are not directly comparable with the December 13 snapshot.
- The pricing check runs daily and compares published rates with the reviewed ones for the same model ID.

## 0.4.0

### Review your week and compare model effort

- Open **Weekly report** from Overview. See changes in token use, cache share and known API-equivalent cost over two seven-day windows. Preview and download a Markdown summary without project names, model IDs, paths, prompts or commands.
- Open **Cost lab → Value Index** for a dated offline comparison of 77 configurations across 23 models. Filter by effort, compare Balanced, Budget and Performance rankings, and try a matching rate card in the simulator. Benchmark scores and price replays answer different questions.
- Expand a signal under **Needs Attention** to open the sessions behind it. Check the timeline before treating a repeat or a session with no edits as wasted work.
- Clear filters and dates when a scan looks empty. The CLI doctor reports Node and SQLite readiness. The demo explains how to investigate your first local repository.

- Capacity checks provider usage when it opens and every minute while it stays open. **Refresh provider usage** and its 30-second cooldown remain. Other views and the demo never run provider commands.
- Capacity skips Claude Code’s wait for terminal input and allows up to 30 seconds for usage readings. A failed refresh explains whether Claude timed out, needs subscription sign-in, or returned unreadable data.
- Codex capacity no longer goes stale after idle time. Each Capacity check asks the signed-in Codex app server for account limits, without a model request or reading credentials. If that fails, Capacity says why and shows the latest Codex session log at its original time. Weekly-only plans show no short window.
- Gemini Helium sessions are priced at Standard API rates, including Antigravity's `gemini-4-helium` alias and effort variants. No cache-write rate or January 2027 change is assumed, because Google lists none for Helium.
- Codex Capacity keeps a successful live reading for 30 minutes even if a newer log line appears from another session.
- Capacity, Settings and the README explain privacy in plain words: local history stays on your computer, and Capacity checks only limits through your signed-in tools without sending prompts or code. Settings no longer says Codex limits come only from local logs.
- Ten OpenCode free models cost $0 when OpenCode's own provider served the exact model ID. Cost lab labels them **Free**, Settings no longer lists them as missing prices, and other providers, near-match IDs and cache writes stay unknown. Rates you set take precedence.

### Faster reports and readable sessions

- **Efficiency** no longer waits for the full dashboard. Filters load from a small options request, and the report is reused for the same filters and scan. A revisit shows the last result right away with an “Updated” time, refreshes it in the background after a minute and keeps it if a refresh fails, with **Retry**. Rescans, refresh, settings changes and clearing local data start fresh.
- Efficiency leads with what needs attention, collapses quiet sections, shows shares when the totals allow it and explains how each signal is measured. A first visit explains the wait while local transcripts are read, and search loads the sessions in scope only when you type.
- The dashboard response sends each session once instead of also nesting it under its repository, roughly halving its size.
- **Sessions** shows a clean two-line title and seven core columns that fit a 1280px window. Long repo names are shortened with the full name on hover. Outcome, duration and technical columns are optional, and columns you chose before upgrading carry over. Untitled and duplicate titles get a distinct short ID, including the day of each split Claude row. Code such as `Promise<void>` stays in titles and search. Phones show each session as a card. Session detail shows the full original title on request and names the model that used the most tokens.
- Tables size to their content and fade at the edge when they scroll. Settings price fields have labels and stack into cards on phones.
- Data quality opens the sessions behind parse and unverified-repo warnings. Command failures, RTK, Models, Repo detail and Cost lab have clearer empty states, plurals, dates and mobile layouts. The simulator opens with a target model selected.

### Honest gaps, safer settings and scoped diagnostics

- Overview and repo cost timelines leave gaps for days without pricing instead of plotting $0, label partially priced days, and average only priced days. Empty calendar days appear as real zeros, so dates are evenly spaced. Small money axes show cents ($0.15, $0.45).
- **Settings → Pricing** shows Input, Cached input and Output for each model, with **More rates** for reasoning and cache writes. Save and Reset stay in view with a status line beside them. Unsaved edits survive refreshes and navigation, a failed save keeps them and says why, and a browser reload asks first.
- Command failures, Efficiency, Data quality and Session detail state what their results cover: classified sessions, requests with transcript evidence, verified repos versus unmatched folders. Parser warnings link to Metadata. Diagnostics tabs show their own counts.
- Cost lab says its rate toggle applies only to Cost lab, and cache figures read as a discount versus plain input rates, not savings. Capacity leads with the tightest remaining allowance.
- Repos and Models fit a 1440px window and become cards on phones. Sort headers announce their order. Sessions on phones collapse secondary metrics and quick filters, which now show match counts. Models drops its duplicate bar chart, compare chips scroll in one row on phones, and Value Index collapses unranked configurations.

## 0.3.0

### Compare usage across agents and projects

- [Explore the browser demo](https://demo.repospend.com/) with seven days of sample activity and no installation.
- Run `npx repospend demo` to explore the dashboard with fictional sessions, simulated capacity and sample diagnostics. Demo exports contain only sample sessions and local settings writes are disabled.
- Open **Agents** to rank coding clients by tokens, sessions or known API-equivalent cost. See recorded model and effort, active periods and the largest sessions for each client.
- Use **Overview** to compare the previous period, split tokens by agent and open a repository or model from a chart. Save filtered views locally and press `/` to search the current results.
- Compare up to three models in **Models**. Inspect daily trends and keep your place when returning from repository and session details on desktop or mobile.
- Search **Cost lab** by provider, name or version. Compare up to three rate cards on the same recorded usage, with excluded requests shown for each estimate.

### Check limits and investigate waste

- **Capacity** separates account-wide quota readings and reset times from local estimates. Provider refresh is explicit. The subscription-only check is advisory and cannot enforce billing settings.
- **Efficiency** highlights repeated actions, large tool outputs, cache gaps and recorded retries where evidence exists.
- **Diagnostics** groups command failures, RTK and data quality. RTK reports separate oversized outputs and recoveries and label inferred attribution.

### Loading

- Packaged scans run in background workers. Recent views avoid a speculative 30-day scan and reuse parsed Claude records within a scan.

## 0.2.1

Run `npx repospend` with Node.js 22.12 or newer.

- Use Node’s built-in SQLite reader for Antigravity, OpenCode, Codex and opt-in Cursor. All six automatic sources now work when npm skips dependency install scripts.
- Remove native rebuilds. SQLite reads use private temporary copies so opening a database cannot create journal files beside your originals.
- Check the published package layout in CI with install scripts disabled.

## 0.2.0

- Import Gemini CLI, Antigravity, and OpenCode usage automatically (source ids `gemini-cli`, `antigravity`, `opencode`). SQLite sources are opened read-only without journal or WAL sidecars; malformed, missing, or old-schema files warn instead of stopping the scan. Cursor stays opt-in.
- Add the Cost lab view (`/cost-lab`) and a local `/api/analysis` endpoint. Cost lab follows the dashboard filters and shows a what-if simulator that reprices your actual recorded requests on another rate card (per-request long-context tiers kept), cache insights (hit rate, read savings, write premium, writes of unknown duration), cost per task, estimated cost per commit from local `git log` with unmatched spend kept visible, weekly change drivers by model, repo, and source, and pricing coverage.
- Add optional historical pricing ("Rates on request date") as a local recalculation that never changes settings. Current rates remain the default.
- Add the GPT-6.3 Astra card ($8/$0.40/$10 30-minute write/$20 12-hour write/$40; whole request above 272K input at $16/$0.80/$20/$40/$60). End GPT-5.6 Sol promotional rates on November 30 and Gemini 4 Argon and Carbon introductory rates on December 1.
- Publish the reviewed pricing dataset `docs/pricing-data.json` (source links, review date, effective intervals), shared with the RepoSpend website. Runtime rates still come from the bundled table in `packages/core/src/pricing.ts`; a parity test keeps the two identical, CI checks consistency on every push, and a weekly job flags stale reviews and provider drift. Label pricing coverage as exact, inherited, override, partial, or unknown.
- Fix GitHub Copilot reasoning so OTEL output that already includes reasoning is split once, while legacy records are not subtracted twice. Keep per-model slices for mixed-model Copilot sessions.
- Keep Claude transcript events without a timestamp in session totals (dated by the neighbouring event and flagged). Price cache writes without a recorded TTL at the 5-minute rate and flag them instead of inventing a split.
- Fix a Codex double count when a session's per-turn deltas and a cumulative checkpoint at an offset both cover the same turns.
- Make date filters and daily/hourly charts request-aware when every request is timed: a session that spans the window boundary keeps one row but contributes only the requests inside the window, repriced with your current rates. Sessions with partial timing still use their start time.
- Add `pnpm test:e2e`, an end-to-end check of the packaged CLI, local API, and dashboard (desktop and mobile) against a disposable home directory.
- Update the pinned pnpm toolchain to 10.34.9 and Vite to 6.4.6; allow install build scripts only for native SQLite and esbuild.

## 0.1.9

- Add exact GPT-6.2 Astra and Sol rates, including per-request long-context rules, and Claude Fable and Mythos 5.2 Standard and Fast rates. Refresh pricing coverage for Gemini 4 and MAI Code 2 in Copilot. Show inherited rates in session warnings and the confidence report.
- Count Codex response records and their matching token-count events once, and preserve mixed-model attribution when cumulative-only checkpoints coexist. Flag unmatched checkpoints that can make totals incomplete.
- Group linked Git worktrees by their owning repo, retain checkout and branch metadata, and filter repo sessions by checkout.


## 0.1.8

- Add explicit GPT-6.1 Terra Standard API-equivalent pricing ($1 input / $0.05 cached input / $5 output per 1M) with alias, snapshot, and custom-override handling, and per-request long-context cards for GPT-6/6.1 models: a single request over 272,000 input tokens reprices that request at 2x input/cache rates and 1.5x output rates. The same per-request tiers now cover the GPT-5.x Standard cards (5.6 Sol/Terra/Luna, 5.5, 5.5 Pro, 5.4, 5.4 Pro); mini and nano have no published tier and stay flat.
- Price each Codex request with the model that was active for it instead of the session's first model, keep per-model token/cost slices on the session for accurate model rollups and filters without duplicating sessions, and fall back to session-level pricing with an explicit `assumed_short_context_rates` / `missing_long_context_pricing` assumption when per-request detail is unavailable.
- Normalize OpenAI nested cache usage (`input_tokens_details.cached_tokens`, `cache_write_tokens`) and 30-minute/12-hour cache-write TTLs through token aggregation, pricing, exports, and the pricing editor; unclassified writes keep billing at the generic cache-write rate, and the Codex parse cache is versioned (`parse-v2`/`codex-session-v2`) so older cached breakdowns are rebuilt.
- Protect the local dashboard, JSON, and CSV export endpoints against DNS-rebinding via non-local `Host` headers, while still allowing localhost, `127.0.0.1`, `[::1]`, health checks, and CLI requests without a Host header; no login or auth UX added. Encoded forms of those paths (for example `/api/%64ashboard`) are decoded the same way the router decodes them before the guard runs, so percent-encoded GET and HEAD requests cannot evade the check.
- Keep intentional flat custom prices for canonical GPT-6/6.1 and tiered GPT-5.x models at request sizes above 272K input tokens instead of silently switching to the bundled long-context card; a user-saved long-context card still re-enables tiered pricing for that model. Settings reads the engine's base→long-context mapping so alias bases such as `gpt-5.6` label their real long-context card correctly, and a shared card is only called "not applied" when every base that maps to it is a custom flat card.
- Project only the selected models' `modelUsage` slices into filtered accounting — tokens, costs, cache totals, model groups, repo/day/hour summaries, and exports — while preserving one session identity per filtered session, and rank each model's top repository by that model's own slices rather than whole-session spend.
- Refresh runtime dependencies within approved ranges (Fastify 5.12.7, @fastify/static 10.1.8) and patch transitive audit findings via scoped overrides (find-my-way, fast-uri 3.x, tinypool, postcss, nanoid, js-yaml, brace-expansion, vite 6.4.5 for the test toolchain). The public runtime floor is now Node >=22.12 because @fastify/static 10 requires `content-disposition` 3 (ESM-only) — the packaged CLI and dashboard were verified on Node 22.12.0, and CI checks Node 22.12.0 and 24.
- Bump Vitest to 3.2.7 and esbuild/sharp to their latest compatible patch releases; remaining audit findings are moderate and limited to Vitest's browser-mode mocker, which RepoSpend does not use.

## 0.1.7

- Correct Claude Sonnet 5.5 cache reads to $0.10 per million tokens following the October 7 price reduction, without changing Sonnet 5 or intentional custom overrides.
- Add Claude Haiku 5.5 pricing for prompts up to and over 100,000 tokens, including both cache-write TTLs. Price deduplicated Claude and Copilot inference requests before summing session costs; leave aggregate-only Haiku usage unpriced when request lengths are unknown.
- Add Gemini 4 Argon and Copilot aliases at introductory $2 input / $0.10 cached input / $10 output rates, with the November 30 promotion expiry recorded in pricing documentation.
- Preserve exact custom snapshot cards and migrate unchanged Sonnet 5.5 rows in legacy full-table pricing settings.
- Sum unrounded request costs before rounding the session estimate to six decimal places.
- Keep inherited Haiku snapshot edits on the shared base card, expose the higher-tier card alongside used models, and explain missing request context and auxiliary model rates in pricing triage.
- Preserve Haiku rate-card identity while typing or clearing numeric fields, keep pricing columns compact, and show readable request-pricing diagnostics across repo views.
- Cache model resolution within each session's cost calculation and preserve tolerated numeric-string Claude input counts during deduplication.

## 0.1.6

- Add explicit GPT-6.1 Sol Standard API-equivalent pricing, including its lower $0.10 cached-input rate, without changing GPT-6 Sol estimates.
- Resolve date-suffixed GPT model IDs to the correct generation while preserving custom snapshot overrides, including case-insensitive and provider-prefixed aliases, and unknown fast-mode cards.
- Add model pricing and Codex usage guide links to the README and AI-readable documentation, with current pricing sources and estimate limits.

## 0.1.5

- Correct GPT-5.6 Sol and its alias to the current promotional rates, preserving custom pricing overrides.
- Add explicit Claude Sonnet 5.5 rates and newer Gemini Flash, MAI-Code, Grok, and Kimi Copilot models.
- Price Claude Opus 4.8, 5, and 5.5 fast-mode usage separately, including mixed-speed sessions and cached token buckets.
- Keep fast requests without a published rate unpriced rather than inheriting Standard rates.
- Prevent date-suffixed older Claude model IDs from inheriting newer model prices.
- Record promotional pricing dates and update model aliases and pricing documentation.

## 0.1.4

- Add exact Standard API-equivalent rates for GPT-6 Astra, Sol, and Luna, including cached input and cache writes.
- Add Claude Fable 5.1, Mythos 5.1, Opus 5, and Opus 5.5 rates, including the lower cache-read rates for the newest models.
- Leave unlisted fast-mode model IDs unpriced instead of silently applying Standard rates.
- Keep legacy full pricing files eligible for bundled rate updates as new model rows are added, while preserving custom pricing overrides.
- Correct the Claude Sonnet 5 pricing note to reflect Anthropic's permanent $2 input and $10 output rates.
- Document the limits of short-context Standard pricing estimates for long-context and other processing modes.

## 0.1.3

- Correct GPT-5.6 Terra and Luna API-equivalent pricing to the reduced July 30, 2026 OpenAI rates, including cached-input and cache-write rates.
- Migrate legacy full pricing files so the new Terra and Luna defaults take effect while preserving sparse user overrides and custom model rows.
- Improve unverified repo and folder grouping by using the outermost project marker below a safe shared-folder boundary, keeping nested non-Git workspace paths together without collapsing them into broad folders such as `Desktop`.
- Show paths relative to the home directory for unverified workspace labels so similarly named folders such as `src` remain distinguishable.

## 0.1.2

- Add bundled GPT-5.6 API-equivalent pricing for the Sol, Terra, and Luna tiers, including cache-write and cached-input rates.
- Add bundled Claude Sonnet 5 introductory pricing through August 31, 2026, with dated model ID family pricing and a note for the standard September 1, 2026 rate.
- Add Claude Opus 4.8 fast mode pricing and keep special fast-mode rate cards separate from regular Opus family fallback.
- Add GitHub Copilot pricing coverage for MAI-Code-1-Flash and Kimi K2.7 Code, including suffix variant matching for local Copilot model IDs.
- Add the OpenAI GPT-5.6 preview pricing source to the bundled pricing metadata shown in Settings.
- Ignore local generated `marketing/` assets so release diffs stay focused on source, docs, and packaged files.

## 0.1.1

- Add bundled Claude Fable 5 and Claude Mythos 5 API-equivalent pricing, including dated model ID family pricing and future Fable/Mythos version fallback.
- Price Claude cache writes from the local 5-minute vs 1-hour TTL split when transcripts expose it, with the 1-hour rate kept as the fallback for unsplit cache creation.
- Improve the dashboard filter bar by replacing always-expanded filter groups with compact dropdowns that close when another filter opens, Escape is pressed, or the user clicks outside.
- Move the Overview timeline and chart controls directly under the KPI row, keeping diagnostics such as Token Counting in Settings instead of the daily-glance flow.
- Replace Settings save and local-cache actions that forced full page reloads with React refetches that preserve page context.
- Improve chart readability with stable repo colors, positive-only minimum bar size, and a model distribution share panel for skewed model usage.
- Reduce badge and copy noise by quieting provider badges, preserving outcome color, simplifying empty filter copy, and showing a compact filtered-view notice on pages without the filter bar.
- Improve responsive and accessibility polish with a horizontal narrow-width nav, safer filter popover alignment, system font fallback, tabular numeric values, and reduced-motion CSS.

## 0.1.0

- Add GitHub Copilot support for local OTEL exports, Copilot session-state files, and VS Code Copilot Chat transcript/debug files, leaving cost unknown when local data lacks full token splits.
- Add Copilot source status, labels, settings metrics, quick links, tests, API-equivalent model pricing aliases, and VS Code model metadata recovery.
- Add Claude service-tier metadata and Codex current-config service-tier visibility in the dashboard cost summary and settings.
- Add a Data Doctor confidence report in the dashboard, Settings, and `repospend doctor`, covering token coverage, pricing coverage, repo verification, parser issues, source warnings, and empty-data states.
- Add pricing-gap triage in Settings and Usage Health, with one-click review of unpriced token-bearing sessions and clearer separation between missing model rates and missing token detail.
- Add bundled Claude Opus 4.8 pricing and inherited pricing labels for nearby newer Claude and GPT model IDs when an exact local rate is not present.
- Improve dashboard scanability by simplifying the Overview, promoting "Start here" actions, normalizing compact number/model labels, cleaning noisy markdown session titles, and adding a Sessions cost-outlier legend.
- Improve Agent Friction by treating command failures as triage evidence, routing review actions directly to command evidence, and avoiding false positives from source text or HTTP-style status codes.
- Add dashboard-style filters to CLI summaries and exports, and apply API export filters consistently across JSON and CSV.
- Harden localhost settings/cache mutations with Host and Origin checks for local API writes.
- Remove unused budget configuration and UI/documentation copy so old budget fields are intentionally dropped on the next config save.
- Improve README, package metadata, AI-readable docs, and dashboard screenshots for repo-level AI coding usage discovery while keeping Cursor experimental and RTK framed as token-reduction workflow context.
- Move detailed source paths and Cursor troubleshooting into `docs/data-sources.md`, and publish the linked docs with the npm package.
- Raise the Vite chunk warning threshold to match the current local dashboard bundle size.

## 0.0.9

- Cache parsed Codex session summaries under `~/.repospend/cache` so unchanged large transcripts reload much faster.
- Limit local source scanning to the active dashboard date window when possible, reducing default last-7-days scan work.
- Warm a bounded last-30-days cache in the background after the default last-7-days dashboard loads, without auto-scanning all-time history.
- Make refresh/rescan/retry actions clear RepoSpend's parse cache before reloading local logs.
- Add an Advanced settings action to clear only the parse cache and reload without deleting pricing or source settings.
- Keep demo mode from reading, warming, or clearing the real local parse cache.
- Make experimental Cursor support opt-in so default scans and dashboard surfaces stay focused on Codex and Claude Code unless Cursor is explicitly enabled in Settings.
- Add a local Data Sources setting for enabling Cursor, with copy explaining that reliable Cursor tokens, model names, and costs are often unavailable from local transcript files alone.
- Hide Cursor quick links, loading-state rows, and status copy while the experimental Cursor source is disabled.
- Improve Cursor CLI metadata recovery by inferring transcript dates and repo paths from Cursor's local project/transcript paths when records omit timestamp or cwd fields.
- Avoid an unnecessary standalone Codex session pass for sessions already imported from the Codex SQLite thread index.

## 0.0.8

- Make `repospend serve` and `npx repospend` recover when the default localhost port is already in use by trying nearby ports instead of exiting with `EADDRINUSE`.
- Print a clear message when RepoSpend falls back from the requested port to the actual dashboard port.
- Add a Models view with per-model token shape, API-equivalent cost, cache reuse, top repo, latest activity, and one-click filter into Sessions.
- Reorder the Overview so the Top repositories and Waste signals panels appear higher on the page.
- Refresh the dashboard accent color from purple to teal across nav, KPI cards, and the metric timeline.
- Replace the Sessions page mini-stats with filter-aware totals (tokens, API-equivalent cost, sessions needing review, edits, commands).
- Make the filters bar scroll with the page instead of sticking to the top.
- Collapse the "How Agent Friction is classified" explainer into a disclosure to reduce vertical noise on the Agent Friction page.

## 0.0.7

- Add experimental Cursor support with read-only discovery for local JSONL transcripts and SQLite/vscdb storage, keeping sessions visible when token or cost data is unavailable.
- Include Cursor in source filters, dashboard source health, README data-source documentation, and CLI help.
- Track known vs. unknown-cost sessions in grouped breakdowns so mixed Cursor or Claude data does not hide partial cost coverage.
- Improve Claude Code aggregation by merging duplicate streaming usage rows with per-field maxima, deduplicating resumed usage after that merge, and splitting multi-day/model sessions into activity-day segments.
- Improve Codex token aggregation by skipping duplicate or stale `last_token_usage` snapshots while preserving post-compaction token deltas.
- Refresh the dashboard IA and UI copy around "AI providers", "apps / surfaces", repo-or-folder grouping, quick actions, filter summaries, and Cursor usage links.
- Improve the local scan loading state with elapsed timing, staged scan context, source-level hints, and previous-scan context while refreshes are running.
- Ignore local `.codex/` files.

## 0.0.6

- Improve Codex session metadata recovery from rollout logs, including standalone Codex Desktop sessions and imported Claude model metadata.
- Add an optional source-scoped app display mode so shared surfaces can be shown as source-specific entries such as "Codex on VS Code".
- Improve sparse timeline charts and RTK unavailable-state guidance in the dashboard.
- Document why RepoSpend token totals can differ from `ccusage` while API-equivalent costs still match.
- Show a git-branch icon next to repos with a confirmed git root and a folder icon for path-inferred repos, giving a quick visual signal of data confidence.
- Fix Windows extended-length path prefix (\\?\) handling in git root detection, which caused repos on Windows to incorrectly appear as unverified.


## 0.0.5

- Fix Codex token under-count on long sessions by summing per-turn `last_token_usage` instead of taking the max of `total_token_usage`, which Codex resets on each context compaction.
- Track Codex context compactions per session (auto vs. manual `/compact`) and surface them in the session detail panel.
- Filter Codex startup-context blobs (AGENTS.md/INSTRUCTIONS/environment_context) out of the prompt timeline and prompt counts.
- Dedupe Claude Code token usage across resumed `.jsonl` files using `requestId` + message `id`, so replayed assistant turns are not double-billed.
- Label Codex sub-agent sessions as "Codex subagent" instead of folding them into "Codex app".
- Show the running RepoSpend version in the dashboard footer.
- Publish a GitHub release with the matching `CHANGELOG.md` section whenever a `v*.*.*` tag is pushed.

## 0.0.4

- Automatically retry Codex SQLite access after attempting to rebuild `better-sqlite3` when an `npx` or local install has a Node native module ABI mismatch.

## 0.0.3

- Add initial Claude Code support for local JSONL session transcripts, including projects, timestamps, models, token usage when available, and source status.
- Add source filtering across dashboard data and CLI summaries with `--source all|codex|claude`.
- Add bundled Claude pricing coverage, cache write input pricing, and Claude family pricing fallback for dated model IDs.
- Refresh the dashboard experience with source-aware views, Settings improvements, and fictional demo screenshots.
- Document supported Codex and Claude Code data sources, pricing assumptions, privacy boundaries, security reporting, and release notes.
- Remove the roadmap document from `docs/`.

## 0.0.2

- Add GitHub CI and npm publish workflow support.
- Improve npm package metadata for discovery and release publishing.
- Keep RepoSpend focused on local-first AI coding usage visibility.

## 0.0.1

- Initial public release.
- Add Codex-first local usage dashboard.
- Add CLI entry point for running RepoSpend locally.
