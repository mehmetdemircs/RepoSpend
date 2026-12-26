# Token Accounting

RepoSpend uses one normalized token shape across local clients:

- `inputTokens` is total input for the request/session. When a source reports cache reads or cache writes separately, RepoSpend includes them in `inputTokens` and also stores them in sub-buckets.
- `cachedInputTokens` is the cache-read portion of input.
- `cacheCreationInputTokens` is the cache-write portion of input, when the source exposes it.
- `cacheCreationInputTokens5m` and `cacheCreationInputTokens1h` preserve Anthropic's Claude cache-write TTL split when local transcripts expose `usage.cache_creation`. Writes without a recorded split stay in the unclassified part of `cacheCreationInputTokens`; they are priced at the provider's default 5-minute write rate and flagged as an assumption rather than split by guesswork.
- `cacheCreationInputTokens30m` and `cacheCreationInputTokens12h` preserve OpenAI's cache-write TTL split when usage records expose `cache_write_tokens_details` (flat or nested under `input_tokens_details`); `cacheCreationInputTokens` remains the total write bucket for billing.
- `outputTokens` is visible/non-reasoning output.
- `reasoningTokens` is reasoning output, when the source exposes it.
- `totalTokens = inputTokens + outputTokens + reasoningTokens`.

This keeps total tokens aligned with the amount of model work represented by the normalized session, while still preserving the billable cache buckets needed for cost.

## Why `ccusage` Can Show Higher Totals

`ccusage` displays cache reads and cache writes as addable token buckets. In that accounting style, a total is closer to:

```text
uncached input + cache read input + cache write input + output
```

RepoSpend instead normalizes those cache buckets under input:

```text
inputTokens + outputTokens + reasoningTokens
```

Both views can be useful, but they answer different questions. RepoSpend's total is the dashboard/product total: how much local AI coding usage belongs to a repo, session, model, or day without counting the same cached input twice. `ccusage`'s displayed total is useful as a billable-line-item view, but it will look larger when cache reuse is high.

Do not make RepoSpend's total match `ccusage` by adding `cachedInputTokens` to `inputTokens`. RepoSpend already prices cached input separately in `packages/core/src/pricing.ts`:

```text
billable input = inputTokens - cachedInputTokens - cacheCreationInputTokens
cached input = cachedInputTokens
cache write input = cacheCreationInputTokens
```

Adding cached tokens again would inflate token totals and double-charge cached input in API-equivalent cost.

## Claude Source Scope

RepoSpend scans both Claude project transcripts and Claude Desktop/local-agent
session roots:

```text
~/.claude/projects
~/.config/claude/projects
~/Library/Application Support/Claude/local-agent-mode-sessions
~/.config/Claude/local-agent-mode-sessions
```

Many terminal-first usage tools focus on `~/.claude/projects`. If local-agent
session files exist, RepoSpend can show higher Claude totals than `ccusage` or
Tokscale without a parser bug. When comparing tools, first check whether the
same Claude roots are included.

RepoSpend also preserves the cache-write TTL split when it is present
in local logs:

```text
5-minute cache write = cacheCreationInputTokens5m
1-hour cache write = cacheCreationInputTokens1h
30-minute cache write = cacheCreationInputTokens30m
12-hour cache write = cacheCreationInputTokens12h
unclassified cache write = cacheCreationInputTokens - (5m + 1h + 30m + 12h buckets)
```

OpenAI cache reads and writes may arrive as flat fields (`cached_input_tokens`,
`cache_write_tokens`) or nested (`input_tokens_details.cached_tokens`,
`input_tokens_details.cache_write_tokens` with
`cache_write_tokens_details.ttl_30m_tokens` / `ttl_12h_tokens`). Both shapes
normalize to the same buckets, and `inputTokens` stays inclusive of reads and
writes per the OpenAI API contract.

This is one reason RepoSpend API-equivalent cost can differ from `ccusage`.
Anthropic prices 5-minute cache writes at a different rate than 1-hour cache
writes. RepoSpend applies the recorded TTL-specific rate for each bucket; tools
that collapse all Claude cache creation tokens into a single cache-write column
can drift when a session mixes TTLs or when the chosen single rate does not match
the session's actual cache usage.

## Reasoning Tokens

RepoSpend keeps reasoning tokens separate when the local source exposes them. The accurate treatment depends on the source's raw usage shape:

- If `output_tokens` already includes `reasoning_output_tokens`, RepoSpend subtracts reasoning from output and then stores reasoning separately.
- If a source reports visible output and reasoning as separate non-overlapping fields, RepoSpend can store both directly.
- If a source does not expose reasoning, RepoSpend leaves reasoning at zero rather than inventing it.

Codex local token records currently need the first treatment: reported `output_tokens` can include `reasoning_output_tokens`. RepoSpend therefore normalizes Codex output to visible output and prices reasoning once.

GitHub Copilot OTEL spans follow the OpenTelemetry GenAI convention, where
`gen_ai.usage.reasoning.output_tokens` is already included in
`gen_ai.usage.output_tokens` ([attribute registry](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/registry/attributes/gen-ai.md)).
RepoSpend subtracts it once. Older Copilot records that used legacy reasoning
field names are recognised by field name and by checking whether output already
reconciles with the reported total, so they are not subtracted twice. A comparison tool that reports output inclusive of reasoning and also reports reasoning separately can show a higher cost because reasoning has effectively been counted twice.

## What To Compare In Reviews

When checking RepoSpend against `ccusage`, Tokscale, or another local usage tool:

- Compare the same absolute date window and timezone.
- Compare API-equivalent cost first.
- Compare bucket-level values, not just headline total tokens.
- Treat large cost differences as real discrepancies.
- Treat token total differences as suspicious only after accounting for cache semantics, reasoning semantics, date filters, and cumulative Codex checkpoints.

For Codex, RepoSpend prefers per-turn `last_token_usage` deltas and skips stale duplicate snapshots when available. This avoids under-counting sessions that compacted and avoids over-counting rebroadcast cumulative checkpoints. Each turn keeps the model and provider active when it was logged. When a session has only cumulative totals and changed provider or model, the final total is divided by how much it grew under each. These shares are priced separately but are not requests: Cost lab counts them as aggregates, apart from recorded requests, and Efficiency leaves them out.

Codex sessions can switch models mid-session. Per-turn and direct usage records
each keep the model that was active for that request in the session's
`modelUsage` slices, so per-request pricing and model rollups stay correct
without creating duplicate session rows. Sessions that only expose cumulative
snapshots fall back to the session model and are priced as an aggregate with an
explicit assumption warning rather than invented per-request sizes.

For GitHub Copilot, RepoSpend aligns with ccusage and Tokscale for OTEL-backed
records, but keeps `cachedInputTokens` as a subset of `inputTokens` in the
normalized model. Copilot CLI session-state files can expose output tokens
without input/cache tokens; those sessions are counted as partial token data and
left unpriced until a full OTEL usage record is available.

## Request-Level Usage

Sources that can attribute usage to individual requests (Codex per-turn deltas,
Claude messages, Copilot inference spans, Gemini CLI replies, Antigravity
generations, and OpenCode assistant messages) keep a normalized per-request list
in memory. RepoSpend uses it to:

- price each request with the model and long-context tier that applied to it;
- keep per-model slices for sessions that switch models, so model filters and
  rollups split a mixed session correctly;
- reprice actual requests with another model for the what-if simulator, and with
  dated rates when historical pricing is turned on (current rates are the
  default);
- report cache reuse and weekly change drivers.

The list never leaves the machine: the local API strips it from responses and
exports. Aggregate-only sessions keep their totals but are marked as unknown
request size, so long-context tiers are flagged rather than guessed.

## Known Subtotals

A session that mixes priced and unpriced requests keeps the cost of the priced
ones. `estimatedCostUsd` is that known subtotal and `unpricedTokens` counts the
tokens it leaves out. The cost is undefined only when nothing could be priced.
Repositories, models, days, sources and totals add up both numbers, so views
show "Known $X" with the gap beside it. Averages, medians and percentiles use
fully priced sessions only. JSON and CSV exports include `unpricedTokens`.

A Codex turn that logs only `total_tokens` keeps that total on its own request.
It counts toward the session, its day, its model and weekly totals, and stays
unpriced because there is no input and output split to price.

## Date Windows

Date filters (`--from`/`--to`, the dashboard range) and the per-day and per-hour
charts use request times when a session's request data is complete. Complete
means every request has a timestamp and the requests add up to the session's
token total. A session that started on December 8 and kept working on December
11 therefore shows up in a December 11 window with only its December 11
requests:

- the session keeps one identity: the same row, id, and original start time;
- tokens, per-model slices, the representative model, and API-equivalent cost
  come from the requests inside the window, repriced with your current pricing
  table. Model filters apply after the date slice, so a session whose selected
  model only ran outside the window is left out;
- a session active on several days counts once on each of those days, and its
  tokens and cost split by request time, so daily totals add up to the session
  total. Message counts cannot be split, so they stay on the first day;
- weekly change drivers and commit attribution see the in-window requests even
  when the session started before the two-week lookback.

When request data is partial (any request lacks a timestamp, or the requests
don't account for every session token), RepoSpend doesn't guess. The session
start time decides for the whole session, and sessions with no start time are
left out of date-filtered views. Days and hours use UTC, matching the date
filters.

## Sessions Without Model Requests

Claude Code sessions confirmed to contain only local commands have zero tokens
and a known $0 cost. They stay in session counts but not in missing-usage counts,
coverage, cost per session or model totals. The weekly report counts them in the
week they started, on the same terms.

## Untimed Events

Claude transcript events without a timestamp are kept in the session totals and
cost. They take the day of the nearest timed event in the same transcript, so
their day segment stays inside date filters and per-day charts. Because the
segment then has an untimed request, it follows the partial-data rule above and
is dated by its start time as a whole.

## New Sources In 0.2.0

| Source | Input | Cached input | Cache writes | Output and reasoning |
|---|---|---|---|---|
| Gemini CLI | `tokens.input` (includes cached) | `tokens.cached` | not reported | `tokens.output` is visible output; `tokens.thoughts` is reasoning |
| Antigravity | uncached input + cache reads + cache writes (the local input field excludes cache) | cache-read tokens | cache-write tokens | visible output and reasoning are reported separately |
| OpenCode | `tokens.input` + `tokens.cache.read` + `tokens.cache.write` | `tokens.cache.read` | `tokens.cache.write` | `tokens.output` is output; `tokens.reasoning` is reported separately and priced once |

OpenCode and Antigravity report cache reads and writes outside their input count
(Antigravity cache reads can exceed it), so RepoSpend adds them into
`inputTokens` to keep the subset rule. Gemini CLI already counts cached
tokens inside `tokens.input`, so they are not added again.
