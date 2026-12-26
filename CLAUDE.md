# RepoSpend — Agent Guide

RepoSpend is a local-first dashboard that shows which Git repositories are consuming the most AI coding tokens. It reads local Codex and Claude Code files read-only, groups sessions by repo, and surfaces tokens, cost estimates, models, sessions, and agent friction. No login. No telemetry. No prompt uploads.

For product context, domain terms, and UX principles, read `CONTEXT.md` first.

`AGENTS.md` is a symlink to this file, so the two agent guides can never drift — edit `CLAUDE.md` only.

## Repo Layout

- `apps/server` — local Fastify API (localhost-only)
- `apps/web` — React/Vite/Tailwind dashboard
- `packages/core` — source adapters and aggregation (Codex, Claude)
- `packages/types` — shared normalized model
- `docs/` — publishing notes, ADRs, etc.

## Environment

- Node `>=22.12`, pnpm `10.34.9` (pinned via `packageManager` — use corepack: `corepack enable`).
- Only `esbuild` (Vite) needs a development install script. The shipped CLI uses built-in `node:sqlite` and must work with npm install scripts disabled.
- Monorepo is plain pnpm workspaces — no turbo/nx. Root scripts orchestrate packages with `pnpm --filter`/`-r`.
- `pnpm dev` builds `types`+`core`, then runs server + web in parallel via `pnpm --parallel`.

## Common Commands

```bash
pnpm install
pnpm dev          # run the local app (server + web)
pnpm test         # pnpm -r test across all packages
pnpm lint
pnpm typecheck
pnpm build
pnpm test:e2e     # after pnpm build: packaged CLI + API + dashboard (desktop/mobile) against a disposable HOME
```

Run `pnpm test`, `pnpm lint`, `pnpm typecheck`, and `pnpm build` before opening a PR.

To iterate on a single package or test instead of the whole suite (tests use Vitest):

```bash
pnpm --filter @repospend/core test                       # one package
pnpm --filter @repospend/core test src/dashboard.test.ts # one file
pnpm --filter @repospend/core test -t "name of test"     # one test by name
```

## Pre-Commit Sanity Check (manual)

Before committing changes that touch token aggregation, source adapters (`packages/core/src/sources/*`), pricing, or normalization logic, run a manual cross-check against `ccusage` and compare to the RepoSpend dashboard for the same window:

```bash
npx ccusage@latest          # totals for the current period
npx ccusage@latest daily    # per-day breakdown
pnpm dev                    # open RepoSpend and compare the same window
```

Compare:

- **Total tokens** (input, cached input, output, reasoning) for the same date range.
- **Per-day totals** — look for any day where RepoSpend and `ccusage` diverge.
- **Session counts** — large mismatches usually mean a parser or dedup regression.

Flag any large discrepancy in the PR description (rough rule of thumb: >5% on totals, or any day off by more than a single session). Small drift is expected because RepoSpend normalizes cumulative checkpoints differently from `ccusage`; large drift is a signal to investigate before merging.

**Cost is the source of truth, not token count.** RepoSpend and `ccusage` will routinely show different "total tokens" — especially for Codex sessions with heavy cache reuse — even when costs match to the dollar. The token-count gap comes from accounting style, not a bug:

- RepoSpend treats `cached_input_tokens` as a **subset of** `input_tokens` (matching the OpenAI/Anthropic API contract). `totalTokens = input + output + reasoning`. See `applyFinalUsage` in [packages/core/src/sources/codex-token.ts](packages/core/src/sources/codex-token.ts).
- `ccusage` appears to add cached tokens as a separate addable bucket in its "Total Tokens" column, which inflates the displayed total but does not change billing.

When reviewing a PR that touches token aggregation: if the change moves RepoSpend's token total noticeably closer to `ccusage`, re-check the cost column. A "fix" that adds `cachedInputTokens` to `inputTokens` for display will silently double Codex cost, because [packages/core/src/pricing.ts](packages/core/src/pricing.ts) prices the two buckets separately. **Cost parity is the goal; token-count parity is not.**

Codex per-turn aggregation is also load-bearing: prefer `last_token_usage` (per-turn delta, summed) over `total_token_usage` (cumulative, max). Codex resets the cumulative counter on `/compact`, so max-of-cumulative under-counts any session that compacted. The reasoning is documented at [packages/core/src/sources/codex-token.ts](packages/core/src/sources/codex-token.ts#L128).

### Codex Desktop on Windows

RepoSpend captures Codex CLI usage from `~/.codex/`. The Codex **Desktop app** ships as the MSIX package `OpenAI.Codex_<id>` under `%LOCALAPPDATA%\Packages\` and does **not** persist session transcripts or real per-turn token usage on disk — only Electron caches and debug logs (the lone token-shaped events in those logs are ephemeral generation events like thread-title naming, not session usage). Real session data lives server-side. Do not add a "Codex Desktop" adapter expecting local token data; there isn't any.

## Project Principles

- Keep RepoSpend local-first. No telemetry, no login, no cloud sync.
- Treat source client data (`~/.codex`, Claude Code files) as read-only.
- Keep adapters isolated under `packages/core/src/sources` so new clients can be added without touching dashboard code.
- Preserve repo-first normalization semantics — the product promise is repo-level visibility.
- Cost language is careful: "API-equivalent cost" is an estimate, not the user's actual bill, subscription usage, savings, or invoice.

## Adapter Invariants

- Source client files are read-only.
- Missing, malformed, old-schema, or unreadable source files should warn, not crash scans.
- Preserve repo-first grouping.
- Do not invent token splits or costs when local data is incomplete.
- Claude Code sessions with missing token data should remain visible with unknown cost. The same holds for Gemini CLI, Antigravity, and OpenCode sessions.
- Open SQLite sources (Codex state, Antigravity, OpenCode, Cursor) read-only without creating journal, WAL, or shm sidecars; reuse the helper in `packages/core/src/sources/sqlite-snapshot.ts`.
- Codex compresses older rollouts to `.jsonl.zst`. Stream them; never load a whole transcript as one string or array.
- `claude_local_commands_only` needs a finished output for every command and no other record type. `api-request-route` is neutral: Claude Code writes it when a session opens, before any request. When unsure, leave the session a usage gap.
- Fill `pricingRequests` when a source records request-level usage. It stays in memory for Cost lab repricing; the API and exports must never return it.
- Source-specific token rules: OpenCode `tokens.input` excludes cache reads/writes (add them into input); Gemini CLI `tokens.input` already includes cached tokens; Antigravity cache reads can exceed input and are additive.
- Two token-accounting rules are load-bearing — see the **Pre-Commit Sanity Check** above for the full reasoning and file references:
  - Codex cumulative checkpoints are not naively summed: prefer per-turn `last_token_usage` deltas, fall back to max of `total_token_usage` only when no deltas exist.
  - `cached_input_tokens` is a subset of `input_tokens`, never an additive bucket — adding them on top silently doubles Codex cost.

## Adding A Source Adapter

Add adapter code under `packages/core/src/sources`. Convert source-specific data into the shared normalized model in `packages/types`, then expose it through the server data layer.

## Verification By Change

- Core/source adapters: `pnpm --filter @repospend/core test`, then `pnpm test`.
- Shared types: `pnpm --filter @repospend/types build`, then `pnpm typecheck`.
- Web/UI: `pnpm --filter @repospend/web lint`, `pnpm --filter @repospend/web typecheck`, and `pnpm --filter @repospend/web build`.
- Server/API: `pnpm --filter @repospend/server test`, then `pnpm --filter @repospend/server typecheck`.
- Pricing: change `packages/core/src/pricing.ts` and the reviewed `docs/pricing-data.json` together (the core parity test fails otherwise), then run `node scripts/check-pricing-data.mjs` (`--freshness` for review dates).
- Release/package changes: also read `docs/PUBLISHING.md`, and run `pnpm build && pnpm test:e2e` and `node scripts/test-packed.mjs`. For source tests on Node 22.12 or 23.0–23.3 set `NODE_OPTIONS=--experimental-sqlite`. The packaged launcher handles these versions automatically.

## UX And Copy

- Say "API-equivalent cost" or "estimated API-equivalent cost".
- Do not imply the estimate is the user's actual bill, subscription usage, savings, or invoice.

## Conventions

- TypeScript across the stack; prefer narrow types in `packages/types`.
- Don't introduce project-level setup files that the first run requires — first run should work with zero config.
- Don't add dependencies on cloud services or analytics.

## Agent skills

### Issue tracker

GitHub Issues in mehmetdemircs/RepoSpend. See `docs/agents/issue-tracker.md`.

### Triage labels

Using defaults: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context (CONTEXT.md at the repo root). See `docs/agents/domain.md`.
