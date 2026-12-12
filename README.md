# RepoSpend — local AI coding cost tracker

RepoSpend is a local-first dashboard for tracking AI coding token usage and API-equivalent spend by repository, session, model, and tool. It supports local Codex, Claude Code, GitHub Copilot, Gemini CLI, Antigravity, and OpenCode usage data (Cursor is opt-in), runs with `npx`, and does not upload prompts, code, transcripts, or usage data.

[![npm version](https://img.shields.io/npm/v/repospend)](https://www.npmjs.com/package/repospend)
[![npm downloads](https://img.shields.io/npm/dm/repospend)](https://www.npmjs.com/package/repospend)
[![license](https://img.shields.io/npm/l/repospend)](./LICENSE)
[![node](https://img.shields.io/node/v/repospend)](https://www.npmjs.com/package/repospend)
[![CI](https://github.com/mehmetdemircs/RepoSpend/actions/workflows/ci.yml/badge.svg)](https://github.com/mehmetdemircs/RepoSpend/actions/workflows/ci.yml)

RepoSpend turns local AI coding usage data into a repo-level cost dashboard, so
developers can see which projects, sessions, models, and tools are driving token
usage and estimated API-equivalent cost.

Project links:

- Website: [https://repospend.com](https://repospend.com)
- GitHub: [https://github.com/mehmetdemircs/RepoSpend](https://github.com/mehmetdemircs/RepoSpend)
- npm package: [`repospend`](https://www.npmjs.com/package/repospend)
- AI-readable summary: [docs/llms.txt](docs/llms.txt)

## Model pricing and usage guides

RepoSpend 0.2.0 (December 12, 2026) adds automatic local imports for Gemini
CLI, Antigravity, and OpenCode, and a **Cost lab** view: a what-if simulator that
reprices your actual recorded requests on another rate card, cache insights,
spend per task, estimated spend per commit, weekly change drivers, and optional
historical pricing (current rates stay the default). Pricing coverage is labelled
exact, inherited, override, partial, or unknown. The reviewed rates, with source
links and review dates, are published in
[docs/pricing-data.json](docs/pricing-data.json); a test keeps RepoSpend's bundled
table identical to it, and a weekly CI job flags stale or drifting rates. These are API-equivalent estimates, not invoices. See
[pricing methodology](docs/pricing.md) for rates, effective dates, and custom
overrides.

RepoSpend includes an exact **GPT-6.3 Astra** card (released December 11, 2026):
$8 input, $0.40 cached input, $10 30-minute and $20 12-hour cache writes, and $40
output per million tokens; a request above 272K input tokens is priced at
$16/$0.80/$20/$40/$60 for the whole request
([OpenAI pricing](https://developers.openai.com/api/docs/pricing.md)). GPT-5.6
Sol's promotion ended November 30, and Gemini 4 Argon and Carbon moved to
$4/$0.20/$20 on December 1
([Google AI Studio pricing](https://aistudio.google.com/docs/pricing)). Claude
rates are from [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing).

RepoSpend includes exact **GPT-6.2 Astra and Sol** cards for Standard requests and applies long-context rates per request above 272K input tokens. The local dashboard and `repospend doctor` flag estimates that use an inherited card. Linked Git worktrees roll up to their repository and can be inspected in the repository’s Sessions tab.

RepoSpend includes explicit **GPT-6.1 Sol** API-equivalent pricing: $2 input,
$0.10 cached input, $2.50 cache writes, and $10 output per million tokens at
Standard short-context rates. GPT-6 Sol keeps its separate $0.20 cache-read rate.
Estimates describe local token usage, not your ChatGPT or Codex subscription bill.

- [GPT-6.3 Astra pricing](https://repospend.com/guides/gpt-6-3-astra-pricing) — rates, the 272K long-context rule, caching, and a worked Codex estimate.
- [GPT-6.3 Astra vs Claude Fable 5.2](https://repospend.com/guides/gpt-6-3-astra-vs-claude-fable-5-2) and [GPT-6.3 Astra vs GPT-6.2 Sol](https://repospend.com/guides/gpt-6-3-astra-vs-gpt-6-2-sol) — the same workloads priced side by side.
- [Gemini 4 cache pricing](https://repospend.com/guides/gemini-4-cache-pricing) — reads, the paid cache writes starting January 12, 2027, and when caching pays off.
- [RepoSpend vs ccusage vs Tokscale](https://repospend.com/guides/repospend-vs-ccusage-vs-tokscale) — what each tool counts and why totals differ.
- [Reducing Claude Code and Codex usage](https://repospend.com/guides/reduce-claude-code-codex-usage) — practical steps, measured per repo.
- [GPT-6.1 Sol pricing and Codex cost tracking](https://repospend.com/guides/gpt-6-1-sol-pricing) — caching, a worked estimate, and local repository usage.
- [AI Coding Price Guide: GPT-6.3 Astra vs Claude](https://repospend.com/guides/ai-coding-price-war) — provider rates and cost per successful task.
- [Pricing methodology and local overrides](docs/pricing.md)
- [Token accounting: input, caching, output, and reasoning](docs/token-accounting.md)

```bash
npx --allow-scripts=better-sqlite3 repospend@latest
```

RepoSpend opens a local dashboard, usually at
[http://localhost:2005](http://localhost:2005).

Best for developers who want to:

- see which repositories are driving AI coding usage
- compare Codex, Claude Code, GitHub Copilot, Gemini CLI, Antigravity, and OpenCode usage locally
- inspect expensive sessions without uploading prompts or code
- understand token shape, cache reuse, model mix, and agent friction

## Preview

![Animated RepoSpend overview and sessions tour with fictional Middle-earth usage data](docs/screenshots/overview-sessions-tour.gif)

Preview media uses fictional Middle-earth demo data. The Lord of the Rings themed
repo names, sessions, prompts, token counts, models, and costs are intentional; no
private repository data is shown.

## What is RepoSpend?

RepoSpend is a local-first AI coding spend dashboard for developers and teams
who want to understand usage by repository instead of only by account, day, or
tool. It reads supported local files in read-only mode, normalizes them into
sessions, and groups them by Git repository.

Use it to inspect Codex token usage, Claude Code token usage by repo, GitHub
Copilot local usage data, model mix, cache reuse, and the sessions behind high
estimated API-equivalent spend.

## Why RepoSpend?

AI coding tools are powerful, but it is hard to see which repo, session, model,
or workflow is responsible for the usage.

RepoSpend helps answer practical questions:

- Which repo is using the most tokens?
- Which sessions were unusually expensive?
- Which model or tool generated the spend?
- What token shape drove the cost: input, cached input, output, or reasoning?
- Are cache reads reducing repeated input work?
- Is spend concentrated in one model, one repo, or one day?
- Where did the agent get stuck retrying commands?
- Which sessions should be exported or reviewed later?
- How much would this usage roughly cost at API-style rates?

Everything stays local.

## Quick Start

Run without installing globally. The flag lets npm 12 run the native installer for
`better-sqlite3`, which RepoSpend needs to read Antigravity, OpenCode and Codex SQLite data.

```bash
npx --allow-scripts=better-sqlite3 repospend@latest
```

Or install it once:

```bash
npm install -g --allow-scripts=better-sqlite3 repospend@latest
repospend
```

RepoSpend starts a local dashboard, binds to localhost, opens your browser, and
prints the dashboard URL. By default it runs at
[http://localhost:2005](http://localhost:2005).

## Supported Tools

| Tool | Status | Notes |
|---|---|---|
| Codex | Most complete support | Tokens, models, sessions, repo grouping, command friction |
| Claude Code | Initial support | Sessions, projects, models, timestamps, tokens when available |
| GitHub Copilot | Initial support | Copilot CLI OTEL exports, Copilot CLI session state, and VS Code Copilot Chat transcripts; costs only when local data includes full token splits |
| Gemini CLI | Automatic, new in 0.2.0 | Local chat JSON/JSONL files; tokens, cached input, thoughts, and models per reply |
| Antigravity | Automatic, new in 0.2.0 | Antigravity CLI conversation databases; per-generation tokens and models, repo from workspace URIs |
| OpenCode | Automatic, new in 0.2.0 | Local `opencode.db`; per-message tokens, cache reads/writes, and models, repo from the session directory |
| Cursor | Experimental opt-in | Local JSONL and SQLite/vscdb discovery; tokens/cost only when local data includes them |
| RTK | Token reduction workflow | Not an AI model or coding assistant; shown by default as workflow context for reducing token waste |

RepoSpend started as a Codex-first release. Claude Code and GitHub Copilot
followed, and Gemini CLI, Antigravity, and OpenCode are new in 0.2.0. Cursor is off by default because accurate
Cursor token usage often requires account-backed usage data rather than local
files alone.

## Requirements

- Node.js `22.12` or newer
- macOS, Linux, or Windows
- Local Codex, Claude Code, GitHub Copilot, Gemini CLI, Antigravity, or OpenCode data for usage analytics
- Optional RTK data if you want token-reduction workflow context
- Cursor data only if you enable experimental Cursor import

If Antigravity or OpenCode files are found but no sessions import, check
`npx --allow-scripts=better-sqlite3 repospend@latest doctor`. A previous plain `npx repospend`
run can leave a cached install without SQLite support. Use the full command
above, including `@latest`, or use the global install. Older npm versions that
already run dependency install scripts can use `npx repospend`.

## What It Shows

RepoSpend helps you break down local AI coding usage by:

- repo, session, day, and hour
- model, source/tool, and app/surface where detectable
- input, cached input, output, and reasoning token shape
- estimated API-equivalent cost
- cache reuse and the estimated cost difference it makes
- weekly change drivers: which models, repos, and sources moved spend
- spend per task and estimated spend per commit, with unmatched spend kept visible
- what-if pricing: your actual recorded requests repriced with another model

The cost analysis lives in the **Cost lab** view (`/cost-lab`) and follows the
same source, app, repo, model, and date filters as the rest of the dashboard.

Nested paths are grouped by Git root so usage rolls up to the repository. When no Git root is available, RepoSpend uses the outermost project marker below a safe shared-folder boundary, such as `package.json`, and keeps the grouping visibly unverified.

## Screenshots

### Repositories

![RepoSpend repositories table with fictional repo usage](docs/screenshots/repos-view.png)

Compare spend, tokens, sessions, cache hit rate, file edits, and token intensity.

### Repository Detail

![RepoSpend repository detail for one-ring-infra](docs/screenshots/repo-detail.png)

Inspect cost concentration, warnings, token shape, sessions, and command signals.

### Models

![RepoSpend models view with fictional model usage and token shape](docs/screenshots/models-view.png)

Compare token shape, API-equivalent cost, cache reuse, and repo concentration.

### Sessions

![RepoSpend sessions table with fictional session titles](docs/screenshots/sessions-view.png)

Search and sort individual AI coding runs by repo, tool, model, cost, and tokens.

### Session Detail

![RepoSpend session detail for a fictional palantir event stream fix](docs/screenshots/session-detail.png)

Review one run's cost, tokens, model, file edits, commands, and issues.

### Agent Friction

![RepoSpend agent friction screen with fictional command issue signals](docs/screenshots/agent-friction.png)

Separate blocking command failures from harmless shell exits.

## Privacy

RepoSpend is local-first. Everything the dashboard shows comes from files already
on your machine.

- No login or account required.
- No telemetry.
- No prompt or transcript uploads.
- It does not modify Codex, Claude Code, GitHub Copilot, Gemini CLI, Antigravity,
  OpenCode, Cursor, or RTK files. SQLite sources are opened read-only, without
  creating journal or WAL sidecar files.
- Cost lab's per-commit estimate reads commit times and subjects with a
  read-only local `git log`; it never fetches, pushes, or contacts a remote.
- It does not claim to match your subscription bill exactly.
- It does not read Codex Desktop server-side sessions that are not stored locally.

## Cost Estimates, Not Invoices

RepoSpend shows **API-equivalent cost**.

RepoSpend estimates cost from local token counts and local pricing assumptions.
It is useful for comparing repos and sessions, but it is not an invoice. Actual
cost can differ because of subscriptions, credits, included usage, account terms,
provider changes, or missing local token data.

For pricing details, see [docs/pricing.md](docs/pricing.md).

### Token Accounting

RepoSpend uses normalized model-work totals:

```text
totalTokens = inputTokens + outputTokens + reasoningTokens
```

Cache reads and cache writes are kept as input sub-buckets and priced once. For
Claude, RepoSpend also uses the 5-minute vs 1-hour cache-write split recorded in
local transcripts when available. This means RepoSpend token totals may look
lower than tools that display cache reads/writes as separate addable token
columns, and Claude API-equivalent cost may differ from tools that collapse all
cache writes into one rate.

For the detailed accounting model and comparison with `ccusage` and Tokscale,
see [docs/token-accounting.md](docs/token-accounting.md).

## Data Sources

RepoSpend only reads local files. It does not edit Codex, Claude Code, GitHub
Copilot, Gemini CLI, Antigravity, OpenCode, Cursor, or RTK data.

| Source | What RepoSpend reads | Notes |
|---|---|---|
| Codex | Local CLI state and session files | Most complete token, model, repo, session, and command-friction support |
| Claude Code | Local project and session JSONL files | Tokens and models are shown when present in local transcripts |
| GitHub Copilot | Local OTEL exports, session-state, and VS Code Copilot Chat files | Full cost requires local input/cache/output token splits |
| Gemini CLI | `~/.gemini/tmp/*/chats/*.json` and `*.jsonl` | Repo from the recorded project root; replies without token fields stay unpriced |
| Antigravity | `~/.gemini/antigravity-cli/conversations/*.db` and `conversation_summaries.db` | Generation and step token metadata only (no conversation text); repo from workspace URIs |
| OpenCode | `~/.local/share/opencode/opencode.db` (or `$XDG_DATA_HOME/opencode`) | Assistant and compaction messages; legacy session/message tables are also read |
| Cursor | Experimental local transcript/database discovery | Off by default; local files vary and often omit exact token/cost data |
| RTK | Local workflow context | Not an AI token source; helps explain token-reduction practices |

Detailed paths, source-specific behavior, and Cursor troubleshooting live in
[docs/data-sources.md](docs/data-sources.md).

RepoSpend-owned settings live under `~/.repospend/`, including pricing overrides,
local app settings, and the parse cache.

## FAQ

### What is RepoSpend?

RepoSpend is a local-first dashboard for tracking AI coding token usage and
API-equivalent spend by repository, session, model, and tool.

### Does RepoSpend upload prompts or code?

No. RepoSpend runs locally, reads supported client files in read-only mode, and
does not upload prompts, code, transcripts, or usage data.

### Which tools does RepoSpend support?

RepoSpend tracks local usage from Codex, Claude Code, GitHub Copilot, Gemini CLI,
Antigravity, and OpenCode automatically. Cursor import is experimental and
opt-in. RTK can appear as workflow context for
token-reduction signals, but it is not an AI model or coding assistant. Support
depth depends on what each tool stores locally; Codex is currently the most
complete path.

### How do I run RepoSpend?

Run it with:

```bash
npx --allow-scripts=better-sqlite3 repospend@latest
```

RepoSpend starts a localhost dashboard, usually at
[http://localhost:2005](http://localhost:2005).

### How is RepoSpend different from ccusage?

`ccusage` is a fast terminal reporter that covers many local sources, including
Claude Code, Codex, Copilot CLI, Gemini CLI, Antigravity, and OpenCode.
RepoSpend is a visual, repo-first dashboard across multiple AI coding tools. It
focuses on repository grouping, session inspection, model mix, token shape,
cache reuse, exports, and command/agent friction signals.

### Is RepoSpend open source?

Yes. RepoSpend is open source under the Apache-2.0 license. The GitHub repository
is [mehmetdemircs/RepoSpend](https://github.com/mehmetdemircs/RepoSpend).

## Compared With Other Usage Tools

RepoSpend is complementary to command-line usage tools. As of December 12, 2026:

- [`ccusage`](https://ccusage.com/guide/) prints daily, monthly, and session
  reports in the terminal across Claude Code, Codex, Copilot CLI, Gemini CLI,
  Antigravity, OpenCode, and other local sources.
- [Tokscale](https://github.com/junhoyeo/tokscale) is a terminal tool covering a
  broad list of coding agents, including OpenCode, Gemini CLI, and Antigravity.
  Its optional `submit` command uploads usage to a public leaderboard.
- RepoSpend is a local dashboard grouped by Git repository, with session detail,
  agent friction, cache insights, what-if pricing, and weekly change drivers. It
  never uploads usage and has no leaderboard or account.

Use a terminal reporter for quick totals. Use RepoSpend when you want to see which
repositories, sessions, and models drive the spend.

When comparing totals, expect some intentional differences:

- RepoSpend includes Claude Desktop/local-agent session files when they exist;
  many terminal-first tools count only `~/.claude/projects`.
- RepoSpend keeps cached input and cache writes as input sub-buckets rather than
  adding them again to headline token totals.
- RepoSpend prices Claude cache writes by the recorded 5-minute vs 1-hour TTL
  split when local transcripts expose it.
- RepoSpend separates Codex visible output from reasoning output so reasoning is
  priced once.

RepoSpend can also show optional RTK workflow context for token-reduction
signals. The dashboard explains the token shape and sessions behind the estimated
API-equivalent spend.

## Commands

Most users only need:

```bash
repospend
```

There are also a few terminal-friendly commands:

```bash
repospend scan
repospend doctor
repospend by-repo
repospend by-day
repospend by-hour
repospend by-model
repospend by-app
repospend export --format json
repospend export --format csv
```

Most commands also accept dashboard-style filters:

```bash
repospend by-repo --source codex   # codex, claude, copilot, gemini-cli, antigravity, opencode, cursor, all
repospend export --format csv --repo my-app --from 2026-05-01 --to 2026-05-29
repospend doctor --model gpt-6.3-astra --sourceApp "VS Code"
```

Use `REPOSPEND_NO_OPEN=1 repospend` if you want the URL printed without opening a
browser.

## Current Limits

- Codex support is still the most complete path for token and command-friction
  analysis.
- Claude Code support is initial: sessions, projects, timestamps, models, and
  token usage are shown when present in local JSONL files.
- Claude Code sessions without local token details are shown with unknown
  tokens/cost.
- Cursor support is experimental and off by default: local transcript/session
  discovery is best-effort, and Cursor may omit token/cost details or change
  local schemas.
- Gemini CLI sessions group by repository only when the CLI recorded a project
  root; older hash-named project folders stay ungrouped.
- Antigravity support reads the Antigravity CLI's local conversation databases.
  Conversations without a workspace URI stay ungrouped.
- New-source sessions without token fields stay visible with unknown cost.
  OpenCode's free gateway models have no rate card, so their usage stays
  unpriced.
- Antigravity and Gemini CLI data seen so far records cache reads but no cache
  writes, so no Gemini cache-write cost is estimated for them.
- Spend per commit is an estimate. Spend that cannot be matched to a commit is
  reported as unmatched rather than spread across commits.
- Historical pricing only covers rate changes in the bundled dataset. It is a
  local recalculation, not a reconstructed invoice.
- Cost estimates do not represent subscription billing, credits, regional
  pricing, or account-specific terms.
- Some older sessions may not include full token, command, or prompt details.
- RTK is workflow context, not an AI token source; it helps explain token-reduction
  practices alongside AI usage.
- On Windows, RepoSpend captures Codex **CLI** usage from `~/.codex/`. The Codex
  **Desktop app** does not persist session transcripts or per-turn token usage to
  disk; real session data lives server-side.

## Develop

From source:

```bash
pnpm install
pnpm dev
```

Useful checks before publishing:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

`pnpm dev` starts the API on
[http://127.0.0.1:4318](http://127.0.0.1:4318) and the dashboard on
[http://127.0.0.1:2005](http://127.0.0.1:2005), with `/api` proxied locally.

## Maintainers

Publishing notes are in [docs/PUBLISHING.md](docs/PUBLISHING.md).

## Security

Please see [SECURITY.md](SECURITY.md) for reporting security issues.

## Changelog

Please see [CHANGELOG.md](CHANGELOG.md) for release notes.

## License

[Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0)
