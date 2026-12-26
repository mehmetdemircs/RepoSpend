# RepoSpend Context

RepoSpend is a local-first AI coding usage dashboard. The product promise is repo-first visibility: show which Git repositories, sessions, models, command patterns, and days are consuming local AI coding tokens.

## Current Version

- Version: `0.4.2`
- Version 0.4.2 adds compressed Codex history, reports prepared ahead for the selected dates and filters, Capacity checks every minute on every page, and stricter CLI options.
- Version 0.4.1 adds Claude Opus 5.6 and Sonnet 5.6 rates, known subtotals with their gaps, pricing coverage in weekly reports and What-if, a daily rate check, and the December 22, 2026 Value Index.
- Version 0.4.0 adds weekly Markdown reports, session evidence, an offline Value Index in Cost lab and first-run recovery.
- Gemini CLI, Antigravity, and OpenCode sources, what-if simulator, cache insights, task/commit spend, weekly change drivers, optional historical pricing, and GPT-6.3 Astra pricing released December 12, 2026
- Scope: early debug release
- Source clients (automatic): Codex (`codex`), Claude Code (`claude`), GitHub Copilot (`copilot`), Gemini CLI (`gemini-cli`), Antigravity (`antigravity`), OpenCode (`opencode`); Cursor (`cursor`) is opt-in and experimental
- Server: localhost-only local Fastify API
- Dashboard: React/Vite/Tailwind dark analytics UI
- Storage: reads Codex from `~/.codex`, Claude Code from local Claude paths, GitHub Copilot from local Copilot paths, Gemini CLI from `~/.gemini/tmp`, Antigravity from `~/.gemini/antigravity-cli`, OpenCode from `~/.local/share/opencode`, and opt-in experimental Cursor data from local Cursor paths; stores RepoSpend-owned local settings and parse cache files under `~/.repospend`
- License: Apache-2.0

## Interactive demo

The local demo runs with `npx repospend demo`. A separate static build uses the same fictional week, with browser-only filtering, in-memory repricing and simulated capacity. See `docs/PUBLISHING.md` for preview and release checks.

## Main Navigation

- **Overview**: high-level token, API-equivalent cost, top repo, session, edit, chart, and insight summary.
- **Agents** groups activity by coding client. A session can represent a subagent or part of a task.
- **Repos**: primary repo-first analysis. Repo rows open focused `/repos/:repo` detail pages.
- **Sessions**: searchable, paginated session inventory. Rows open focused `/sessions/:sessionId` detail pages.
- **Models** groups usage by model.
- **Cost lab** compares API estimates by session, commit and model.
- **Capacity**: account quota observations, resets and subscription-only guidance. Checked when the dashboard opens and every minute on any page.
- **Diagnostics** groups Command failures, RTK and Data quality. Existing report links still open directly. Overview shows the same account-wide weekly readings as Capacity.
- **Efficiency**: effort, repeated reads, tool output, cache changes and retries.
  - **RTK**: token savings from the local `rtk` command proxy when available.
- **Settings**: pricing assumptions, display settings, data sources, token counting, and privacy notes.

## Domain Terms

- **Codex Session**: A local Codex thread or session file imported read-only from `~/.codex`.
- **Token Checkpoint**: A token-count record emitted by Codex logs. Some checkpoints are cumulative, so RepoSpend sums per-turn last_token_usage deltas when present and uses cumulative checkpoints as a fallback.
- **Token Aggregation**: The process that turns Codex token events into normalized input, cached input, output, reasoning, and total token counts, plus method and confidence.
- **Repo Usage Rollup**: A Git-repository-level aggregate that combines normalized sessions, token totals, API-equivalent cost, warnings, command friction, and Token ROI.
- **Dashboard Snapshot**: The filtered, zero-token-cleaned read model used by the local API and dashboard.
- **Usage Health**: Derived signals that explain what looks healthy, what needs attention, and which sessions are affected.
- **Agent Friction**: Command signals focused on important failures, repeated failure clusters, high-impact command issues, and harmless non-zero exits.
- **Pricing Request**: One normalized request (model, input, cached input, cache writes by TTL, output, reasoning, timestamp). Kept in memory for repricing; never returned by the local API.
- **Pricing Coverage**: How an estimate was priced: exact card, inherited card, user override, partial (priced with an assumption, such as short-context rates for an unknown request size), free (an exact provider-listed free model, such as OpenCode Zen free models), or unknown.
- **What-if Simulation**: Actual recorded requests repriced with another model's card, request by request, keeping long-context tiers. A local estimate, not a forecast.
- **Local Commands Only**: A Claude Code session whose transcript holds finished local commands and no model request. Visible, $0, and never a usage gap.
- **Local $0 Rate**: A choice the user makes for one provider and model they run themselves. Never inferred from blank or zero rates.
- **Aggregate**: A model slice or whole session recorded without its separate requests. It is priced as one total and counted apart from recorded requests, never as one.
- **Known Subtotal**: The API-equivalent cost of the priced requests in a session, group or view that also has unpriced ones. Shown as "Known $X" with the missing tokens or requests beside it; `unpricedTokens` carries the gap.
- **Historical Pricing**: Optional repricing with the rates that were effective at each request's date. Current rates are the default and follow published dated changes from their start date.
- **Change Driver**: The model, repo, or source contributing most to a week-over-week change in spend.
- **Commit Attribution**: Estimated spend per commit. Spend that cannot be matched to a commit stays in an unmatched bucket.
- **API-equivalent Cost**: A local estimate based on token counts and public API-style pricing assumptions. It is not the user's actual ChatGPT, Codex, Claude, Claude Code, GitHub Copilot, Gemini, Antigravity, or OpenCode bill.
- **RTK Savings**: Estimated tokens avoided by the local `rtk` command proxy, when local RTK reports are available.
- **Data Health**: Local scan status: files scanned, sessions imported, parser issues, token checkpoints, and last scan time.
- **Comparison Tool Differences**: Expected differences from `ccusage`, Tokscale, and similar tools can come from source scope and accounting semantics. RepoSpend includes Claude Desktop/local-agent sessions when present, keeps cache reads/writes under input instead of adding them again to headline totals, prices Claude cache writes by the recorded 5-minute vs 1-hour TTL split, and separates Codex visible output from reasoning output so reasoning is priced once.

## UX Principles

- Lead with tokens, repos, sessions, and API-equivalent cost, not parser/debug details.
- Keep Data Health and Token Counting visible but lower priority.
- Make large tables paginated and sortable.
- Hide technical columns by default; expose them through column controls.
- Use focused detail pages for sessions and repos instead of crowding list pages.
- Keep cost language careful: estimates are not actual bills, subscription usage, savings, or invoices.
- Keep local-first trust visible: no login, no telemetry, no cloud sync.
- Avoid project-level setup; first run should work without creating repo config files.
- Unknown cost is never shown as $0: charts leave gaps for unpriced buckets, label partially priced ones, and average only priced buckets. Known subtotals keep what they leave out visible, and changes between incomplete weeks read "Not comparable". Days with no activity are real zeros.
- Scope every conclusion to the evidence it covers ("No failures detected in classified sessions", "in N requests with transcript evidence") instead of a blanket all-clear.
- Unsaved settings edits survive dashboard refreshes, navigation and failed saves; a browser reload asks first. The public demo stays read-only.
