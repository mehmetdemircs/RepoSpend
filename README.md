# RepoSpend — AI coding costs by Git repository

Which project drove this week's token spike? Compare Codex, Claude Code, GitHub Copilot, Gemini CLI, Antigravity and OpenCode in one local dashboard. Follow a Git repository down to the session, model and commands behind its usage.

**[▶ Try the interactive demo](https://demo.repospend.com/)** · Seven days of fictional activity. No installation or login.

```bash
npx repospend
```

Requires **Node.js 22.12+** on macOS, Linux or Windows. No RepoSpend account, API key or global installation required. Your browser opens a local dashboard, usually at [localhost:2005](http://localhost:2005).

Explore [agent usage](https://demo.repospend.com/agents), [simulated limits](https://demo.repospend.com/capacity) or [Cost lab](https://demo.repospend.com/cost-lab) in the browser. Run `npx repospend demo` for the same sample workspace on your machine.

[Website](https://repospend.com/) · [Walk through a repo](https://repospend.com/guides/track-ai-cost-by-repo) · [Token cost calculator](https://repospend.com/calculator) · [npm](https://www.npmjs.com/package/repospend) · [Release notes](CHANGELOG.md)

[![RepoSpend showing token usage, estimated cost and top Git repositories in a fictional workspace](docs/screenshots/dashboard-overview.png)](https://demo.repospend.com/)

**How to read the numbers** — Tokens come from local records. Dollar amounts estimate the same work at API rates. Subscription limits come from separate account readings. RepoSpend cannot tell you what a subscription provider will charge.

## Follow a spike from repository to session

1. In **Overview**, compare the selected dates with the previous period. Split usage by agent and open a repository.
2. In the fictional `one-ring-infra` example, one GPT-6.3 Astra session accounts for **$47.17 of $75.15** in estimated cost across three sessions.
3. Open **Diagnostics → Command failures**. A test shard failed repeatedly. Check the session timeline before attributing any of its cost to retries.
4. In **Cost lab**, search for up to three models and compare the same recorded requests at their rates. Check excluded requests and coverage before drawing conclusions.

![Three fictional sessions in one-ring-infra with their share of the repository estimate](docs/screenshots/repo-detail.png)

## Review your week

1. In **Overview**, open **Weekly report**. Cost lab compares the seven days ending at the selected end time with the preceding seven days. It keeps source, app, repository and model filters and ignores the start date. A week including today can still be incomplete.
2. Switch between **Repo**, **Model** and **Source**. Compare the largest changes in known cost with token volume and cached input share. A change in workload or missing rates can change the estimate. To inspect the sessions, apply the same dates in Overview and expand **Review affected sessions** under Needs Attention.
3. Select **Preview weekly report** and check the figures before downloading Markdown. Only the report omits all group names, paths, session IDs, prompts and commands. Exact dates and totals may still be sensitive. The separate full JSON and CSV exports contain local details.
4. Open **Cost lab → Value Index**. Explore the 22 December 2026 [benchmark snapshot](https://repospend.com/value-index#method), filter by effort and try a model with a matching rate card. This reuses the simulator's source selection, replacing its targets. A rate replay keeps recorded token counts. It cannot predict how another effort would change output, quality, latency or your bill.

**Nothing showing?** Clear filters and show all dates. Run `node --version` and `npx repospend doctor` to check your setup. Keep diagnostics private. To explore without local history, run `npx repospend demo`.

[Share feedback on your first week](https://github.com/mehmetdemircs/RepoSpend/issues/new?template=weekly_feedback.yml). Issues are public. Leave out logs, screenshots, identifiable numbers and private project details.

## What you can investigate

| Question | Where to start |
| --- | --- |
| Which client used the most tokens? | [Agents](docs/screenshots/agents.png) ranks coding clients by tokens, sessions or estimated cost. Inspect recorded effort and top projects. |
| Which model changed my usage? | [Models](docs/screenshots/models-view.png) compares three models and shows trends across up to 30 active UTC days. |
| Did the same work repeat? | Efficiency highlights repeated reads, large tool outputs, possible cache gaps and distinct Antigravity retries. |
| How much quota is left? | Capacity shows account-wide readings and reset times when available. Its subscription-only check is advisory. |
| Would another model cost less? | [Cost lab](docs/screenshots/cost-lab.png) reprices the same token counts. Actual output, quality and retry rates can change. |
| Did RTK reduce command output? | Diagnostics separates oversized outputs and recoveries from eligible savings. Agent attribution is inferred. |

[See the same seven days split by coding agent](docs/screenshots/usage-by-agent.png). Press `/` to search filtered results. Saved views keep filters, including selected repository paths, in the local browser. Remove views in the same panel.

[Repositories](docs/screenshots/repos-view.png) · [Sessions](docs/screenshots/sessions-view.png) · [Session detail](docs/screenshots/session-detail.png) · [Command failures](docs/screenshots/agent-friction.png) · [Animated tour](https://repospend.com/screenshots/overview-sessions-tour.gif)

## Supported Tools

| Tool | Status | Notes |
|---|---|---|
| Codex | Most complete support | Tokens, models, sessions, repo grouping, command friction |
| Claude Code | Initial support | Sessions, projects, models, timestamps, tokens when available |
| GitHub Copilot | Initial support | Copilot CLI OTEL exports, Copilot CLI session state, and VS Code Copilot Chat transcripts; costs only when local data includes full token splits |
| Gemini CLI | Automatic | Local chat JSON/JSONL files; tokens, cached input, thoughts, and models per reply |
| Antigravity | Automatic | Antigravity CLI conversation databases; per-generation tokens and models, repo from workspace URIs |
| OpenCode | Automatic | Local `opencode.db`; per-message tokens, cache reads/writes, and models, repo from the session directory |
| Cursor | Experimental opt-in | Local JSONL and SQLite/vscdb discovery; tokens/cost only when local data includes them |
| RTK | Token reduction workflow | Not an AI model or coding assistant; shown by default as workflow context for reducing token waste |

The first six clients are detected automatically. Linked Git worktrees roll up under their repository. On Windows, Codex CLI logs can be available even when Codex Desktop activity is stored only on the server. No local record means no usage to import.

[Source files and limitations](docs/data-sources.md) · [Capacity, Efficiency and RTK methodology](docs/data-sources.md#capacity-efficiency-and-rtk)

## RepoSpend vs ccusage and Tokscale

Use [ccusage](https://ccusage.com/guide/) for terminal usage reports and Claude project summaries. [Tokscale](https://github.com/junhoyeo/tokscale) covers many clients and offers a terminal UI and optional sharing. Use RepoSpend to investigate multiple clients together by Git root, inspect a session and compare model prices against the same requests.

To reconcile totals, match the date range, time zone, sources and pricing mode first. Cached reads are part of input. Adding them again inflates totals. A missing price stays unknown. Sessions and commits are imperfect proxies for completed tasks.

[Side-by-side comparison](https://repospend.com/guides/repospend-vs-ccusage-vs-tokscale) · [Token accounting](docs/token-accounting.md) · [Rates and local overrides](docs/pricing.md)

## Terminal commands

**[▶ Try the interactive demo](https://demo.repospend.com/)** · Seven days of fictional activity. No installation or login.

```bash
npx repospend scan
npx repospend doctor
npx repospend by-repo --source codex
npx repospend by-model --source claude
npx repospend by-day
npx repospend by-hour
npx repospend by-app
npx repospend export --format csv --repo my-app --from 2026-12-01 --to 2026-12-14
npx repospend export --format json
```

Set `REPOSPEND_NO_OPEN=1` to print the dashboard address without opening a browser. Review exported files for private paths and session content before sharing.

## Privacy

- Your local history stays on your computer. RepoSpend runs on localhost with no telemetry, login or cloud sync, and never uploads prompts, code or usage. Scans read source logs and SQLite databases without changing them. RepoSpend keeps its own settings, pricing overrides and parse cache under `~/.repospend`.
- Capacity checks only your limits, using your signed-in Codex, Claude Code and Antigravity tools: when you open it, every minute while it stays open and when you press **Refresh provider usage**. Those tools may contact their providers and update their own local data. RepoSpend sends no prompts or code and requests no AI generation. See the [exact commands and Codex fallback](docs/data-sources.md#capacity-efficiency-and-rtk).
- The commit estimate reads local Git history, including commit subjects and times, without contacting remotes.
- The demo uses fictional activity and simulated limits. It never checks your tools or accounts.

## Frequently asked questions

**Why is my dashboard empty?** Run `npx repospend doctor`, check detected paths in Settings and clear the date and source filters. Try a local CLI session if your desktop client keeps history online.

**Can I check resets without estimating costs?** Open Capacity. Check the last observation time and confirm limits with your provider. A reset cannot be predicted from a repository's estimated dollars.

**Can I use my own prices?** Adjust rate cards locally in Settings. Current rates are the default. Historical pricing applies dated changes where available.

## Guides

- [Codex usage](https://repospend.com/guides/codex-usage) and [Claude Code usage](https://repospend.com/guides/claude-code-usage)
- [Codex limits and resets](https://repospend.com/guides/codex-usage-limits) and [Claude Code limits and resets](https://repospend.com/guides/claude-code-usage-limits)
- [Reduce Claude Code and Codex usage](https://repospend.com/guides/reduce-claude-code-codex-usage) · [Compare API costs](https://repospend.com/guides/ai-coding-price-war)
- [GPT-6.3 Astra pricing](https://repospend.com/guides/gpt-6-3-astra-pricing) · [Astra vs Fable](https://repospend.com/guides/gpt-6-3-astra-vs-claude-fable-5-2) · [Astra vs Sol](https://repospend.com/guides/gpt-6-3-astra-vs-gpt-6-2-sol)
- [GPT-6.1 Sol rates](https://repospend.com/guides/gpt-6-1-sol-pricing) · [Gemini cache pricing](https://repospend.com/guides/gemini-4-cache-pricing) · [All guides](https://repospend.com/guides)

## Develop

We recommend Node.js 24 for development and release checks. If you use Node.js
22.12 or 23.0–23.3, set `NODE_OPTIONS=--experimental-sqlite` in your shell
before running the development server or tests from source. The published CLI
handles this automatically.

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
