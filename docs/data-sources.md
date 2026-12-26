# Data Sources

Your local history stays on your computer: usage scans read local files without changing them, and RepoSpend uploads nothing. Capacity is different: it checks only your limits, using your signed-in Codex, Claude Code and Antigravity tools, when the dashboard opens, every minute while it's open on any page and when you refresh. Those tools may contact their providers and update their own local data. RepoSpend sends no prompts or code and requests no AI generation. The exact commands are under [Capacity](#capacity-efficiency-and-rtk). The demo shows simulated limits and runs none of them.

## Codex

RepoSpend reads Codex data from:

- `~/.codex/state_5.sqlite`
- `~/.codex/sessions`
- `~/.codex/archived_sessions`, only for sessions listed in the database or with a copy in `sessions`

Codex compresses older rollouts to `.jsonl.zst`. RepoSpend streams them with
Node's built-in Zstandard support (Node 22.15 or later in the 22 line, or 23.8
or later) and never writes an expanded copy. On older Node versions a warning
says how many files were skipped and what to install. If the database still
names the old `.jsonl` path, RepoSpend finds the compressed file by session ID.
When several files hold the same session, only the most complete intact one counts, with
the title and details the database stores. That includes archived copies of a
session still in `sessions`, also under another file name: the session ID inside
decides. A file that carries a session ID in its name is taken to hold that session.
Copies are compared before the date range applies. The database can lag behind a transcript, so a session
counts in a date range when its own records reach it. A damaged compressed file
never replaces an intact copy, even if more tokens can be read from it, and the skipped file is named in a warning. Without an intact copy, the damage is reported on its session and the file is read again on the next scan.

The Codex adapter opens SQLite in read-only mode and recursively scans session files when the sessions directory exists. Missing files, old schemas, unreadable paths, and missing fields are reported as warnings rather than fatal errors.

When Codex exposes app metadata, RepoSpend also normalizes where usage came from. It reads SQLite/session fields such as `source`, `originator`, and `thread_source`, then displays friendly labels like `VS Code`, `Terminal`, `Codex app`, or `Codex`.

Codex token records can include repeated cumulative checkpoints and per-turn
usage deltas. RepoSpend prefers `last_token_usage` per-turn deltas when present,
because Codex can reset cumulative `total_token_usage` after compaction. It also
keeps cache reads as a sub-bucket of input and separates reasoning output from
visible output so each billable bucket is counted once.

## Claude Code

RepoSpend scans:

- `~/.claude/projects`
- `~/.config/claude/projects`
- `~/Library/Application Support/Claude/local-agent-mode-sessions`
- `~/.config/Claude/local-agent-mode-sessions`

A session that only ran local commands such as `/usage` made no model request.
When every command in the transcript finished and nothing else ran, RepoSpend keeps
the session visible at $0 and leaves it out of missing-usage checks. Any prompt,
reply, API record, unknown record type or unreadable line keeps it a usage gap.

Claude Code session transcripts are parsed from JSONL files. Useful fields include `sessionId`, `cwd`, `gitBranch`, `timestamp`, `entrypoint`, `message.model`, and `message.usage`. When `message.usage` is present, RepoSpend sums Claude assistant usage records directly. Sessions spanning several days or models are split into day/model segments. Usage records without their own timestamp stay in the split, dated by the nearest earlier record in the transcript. Older transcripts report `cache_creation_input_tokens` without the 5-minute/1-hour split. RepoSpend leaves that remainder unclassified, flags it as `claude_cache_write_ttl_unknown`, and the price table applies its documented default rate. When token counts or model names are absent in a transcript, sessions remain visible with unknown cost.

RepoSpend intentionally includes Claude Desktop/local-agent session roots when
they exist. Tools such as `ccusage` and Tokscale commonly focus on
`~/.claude/projects`, so RepoSpend's Claude totals can be higher when local-agent
sessions are present. In one all-time local audit, RepoSpend's
`~/.claude/projects` slice matched `ccusage`, while the difference came from
`~/Library/Application Support/Claude/local-agent-mode-sessions`.

RepoSpend checks `~/.claude/history.jsonl` only for source status/counting. History-only entries are not imported into usage analytics because they do not include reliable token, model, or transcript data.

## GitHub Copilot

RepoSpend scans GitHub Copilot local files:

- `~/.copilot/otel/*.jsonl`
- the explicit file in `COPILOT_OTEL_FILE_EXPORTER_PATH`
- `~/.copilot/session-state/*/events.jsonl`
- VS Code `User/workspaceStorage/*/GitHub.copilot-chat/{transcripts,debug-logs}`

Copilot OpenTelemetry records can include exact input, cached input, cache
creation, output, and reasoning token fields. Under the OpenTelemetry GenAI
conventions `gen_ai.usage.reasoning.output_tokens` is already included in
`gen_ai.usage.output_tokens`, so RepoSpend subtracts it to get visible output.
The legacy `gen_ai.usage.reasoning_tokens` field is treated as a separate bucket
unless a reported total reconciles only with the inclusive reading. Sessions that
switch models keep per-model slices. RepoSpend imports those directly,
deduping lower-priority agent summary records when a more specific chat span or
inference record is present. Copilot CLI session-state files currently expose
repo context and output-token counts, but not a full input/cache split; RepoSpend
shows those tokens as partial usage and leaves cost unknown rather than inventing
missing input. VS Code Copilot Chat transcripts remain visible even when they do
not contain token data.

## Antigravity

RepoSpend scans Antigravity conversation databases automatically:

- `~/.gemini/antigravity-cli/conversations/*.db`
- `~/.gemini/antigravity/conversations/*.db`
- `conversation_summaries.db` in the same root, for the conversation title and
  workspace (`workspace_uris`)

Each conversation database stores per-call usage as protobuf blobs in
`gen_metadata` (with retries) and repeats it on `steps.metadata` with a
timestamp. RepoSpend decodes only model names and token counts: input, cache
reads, cache writes, visible output, and reasoning. Antigravity reports cache
reads apart from input, so RepoSpend adds them to normalized input as a cached
subset. Response ids dedupe generations, steps, retries, and responses echoed
in subagent conversations. Effort and routing suffixes such as `(High)`,
`-medium`, `-trial`, or `-r` map to the base model's price card. When a call has
no step timestamp, the conversation time is used and the session says so.

## Gemini CLI

RepoSpend scans Gemini CLI chat recordings automatically:

- `~/.gemini/tmp/<project>/chats/*.json` (session documents)
- `~/.gemini/tmp/<project>/chats/*.jsonl` (streamed recordings)

Gemini messages (`type: "gemini"`) carry `tokens.input`, `cached`, `output`,
`thoughts`, `tool`, and `total`. `input` already includes cached tokens (Gemini
API semantics), `thoughts` are reasoning output, and `tool` prompt tokens are
extra input. If a total only reconciles with cached tokens added on top,
RepoSpend treats cached as additive instead. Message ids dedupe streamed
rewrites and JSON/JSONL copies of a session. The `<project>` folder is mapped
back to a workspace through a `.project_root` marker, the `~/.gemini/projects.json`
registry, or a SHA-256 match against registered roots. Unresolved folders stay
visible under an unknown repo.

## OpenCode

RepoSpend reads OpenCode's SQLite database automatically:

- `$XDG_DATA_HOME/opencode/opencode*.db`, defaulting to
  `~/.local/share/opencode/` on macOS, Linux, and Windows

The current schema stores usage on `session_message` rows of type `assistant`
or `compaction` (`model.id`, `tokens.input`, `output`, `reasoning`,
`cache.read`, `cache.write`), with the workspace on `session_v2.directory`.
Older databases with `session` and `message` tables are also supported, and
message ids dedupe migrated copies. OpenCode reports cache reads, cache writes,
and reasoning as separate buckets. The exact free models in
`docs/opencode-free-models.json` cost $0 when OpenCode's own `opencode` provider
served them (see `docs/pricing.md`). Other free or gateway-only models without a
price card stay visible with unknown cost.

### SQLite safety

Antigravity and OpenCode keep databases in WAL mode. A read-only open can still
create `-shm` or `-wal` files next to the source, so RepoSpend copies the
database and its WAL into a private temp folder, reads the copy, and deletes it.
Source folders are never written. Parsed results are cached under
`~/.repospend/cache/` and keyed on the database and WAL size and mtime.

## Cursor

Cursor support is experimental and opt-in because local Cursor files vary by
version, platform, and product surface. Cursor may store useful transcript data
without exact token or cost fields, and some usage data may only exist in
account-backed services rather than local files.

RepoSpend scans local Cursor paths such as:

```text
~/.cursor/
~/.cursor/chats/
~/.cursor/projects/
~/.cursor/projects/*/agent-transcripts/
~/Library/Application Support/Cursor/User/globalStorage/state.vscdb
~/Library/Application Support/Cursor/User/workspaceStorage/
~/.config/Cursor/User/globalStorage/state.vscdb
~/.config/Cursor/User/workspaceStorage/
%APPDATA%\Cursor\User\globalStorage\state.vscdb
%APPDATA%\Cursor\User\workspaceStorage\
```

RepoSpend prioritizes Cursor JSONL transcripts, then searches local SQLite,
`.db`, and `.vscdb` files for chat/composer/agent-like JSON blobs. Unknown or
locked Cursor databases are skipped with warnings. Prompt and response text is
never uploaded.

If Cursor sessions import with unknown tokens or cost, that usually means the
local files did not include exact usage data. RepoSpend keeps the session visible
and avoids guessing.

### Troubleshooting Cursor Import

To inspect what exists locally:

```bash
find ~/.cursor -type f | grep -E "jsonl|sqlite|db|vscdb|chat|transcript"
ls -la "$HOME/Library/Application Support/Cursor/User/globalStorage"
ls -la "$HOME/Library/Application Support/Cursor/User/workspaceStorage"
```

On Linux, replace the `Library/Application Support` paths with
`$HOME/.config/Cursor/User/...`. On Windows, check
`%APPDATA%\Cursor\User\globalStorage` and
`%APPDATA%\Cursor\User\workspaceStorage`.

The normalized usage shape lives in `packages/types`. Adapters that can attribute usage to individual requests (Codex, Claude Code, GitHub Copilot, Antigravity, Gemini CLI, OpenCode) also keep normalized per-request records in memory for local repricing. Codex cumulative-snapshot fallbacks are a single aggregate record with an unknown request size.

For details on cache, reasoning, and comparison with tools such as `ccusage` and
Tokscale, see [token-accounting.md](token-accounting.md).

## Linked Git worktrees

Linked checkouts that point to a common repository `.git` directory roll up to that repository. The session keeps its checkout path and branch. Use the repository's Sessions tab to filter by checkout. If the common Git directory cannot be associated with a checkout root, the local checkout stays under its own path.

## RepoSpend-Owned Data

RepoSpend-owned settings are stored separately under `~/.repospend/`:

```text
~/.repospend/pricing.json
~/.repospend/config.json
~/.repospend/cache/
```

The default editable pricing table is `~/.repospend/pricing.json`; local app
settings live in `~/.repospend/config.json`. RepoSpend caches parsed session
summaries under `~/.repospend/cache/` so unchanged large transcripts reload
faster.

For Codex, each cached JSON file includes session metadata (such as the ID,
title, working directory, timestamps, source, model and provider), token totals
and request usage, tool and file activity, compaction statistics, parse errors
and warnings. It can contain **user prompts and assistant replies** as plain
text in the timeline (up to 80 entries per rollout, each trimmed to 1,000
characters). Command issue records include normalized command text (up to
160 characters), classifications, severity and impact. Up to 12 examples
also include a reason. These excerpts can contain sensitive text.

For Claude Code the cache holds counts, dates, session and folder
names and fingerprints. It never holds prompts, commands, tool arguments or
results. Prompt previews are read from the transcript itself.

The Settings page includes a reset action for RepoSpend-owned files under
`~/.repospend/`. It does not delete or edit anything under source client paths
such as `~/.codex`, `~/.claude`, `~/.copilot`, `~/.gemini`, `~/.local/share/opencode`, or Cursor
storage directories.

## Capacity, efficiency and RTK

Capacity shows the last readings while a check runs. An automatic check within a minute of the last one, such as from a second tab, returns that check's readings. **Refresh provider usage** always checks at once: it joins providers still being asked and asks the others again. Each provider's reading appears when that provider answers. A failed provider keeps its earlier reading with its original time.

Opening the dashboard, each minute it stays open on any page and **Refresh provider usage** start `codex app-server` over stdio, send `initialize`, `initialized` and `account/rateLimits/read`, then close it. No thread or model request is made and RepoSpend never reads Codex credentials. The check has a 12-second limit and a 256 KiB output cap. Windows are labeled by duration, so a weekly-only plan has no short window. If the app server is missing, signed out, slow or unreadable, Capacity names the failure and falls back to the latest quota event in the last 256 KiB of up to 32 recently modified Codex rollouts. That reading keeps its original time and may be an earlier account or an incomplete window. Live and log windows are never mixed. A successful live reading wins while it is current (30 minutes), even if a newer log line appears, because that line can come from another session or account. After a failed check, or once the live reading is older than 30 minutes, the newer of the previous live reading and the latest log event wins. The page names the source. RepoSpend starts `codex` directly without a shell, so on Windows an npm install that only provides a `codex.cmd` shim is reported as unavailable; put `codex.exe` on PATH. The page marks observations older than 30 minutes stale. Expired readings do not reset to 100%. The same checks run the installed Claude Code and Antigravity usage commands. For Claude, RepoSpend skips the check when `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_BASE_URL` is set. Otherwise it runs `claude auth status` and continues only for a first-party claude.ai subscription sign-in, then runs `claude --safe-mode --strict-mcp-config --no-session-persistence --settings '{"fastMode":false}' --tools "" -p /usage` with a 30-second limit. `/usage` is Claude Code’s built-in usage command, with tools disabled and no saved session. For Antigravity it runs `agy usage --json` with a 12-second limit. Both start from your home folder without a shell, close standard input and accept at most 128 KiB of output. Overlapping checks share one run per provider. Command-line reports and the demo never run them. They may contact their providers and update their own local data. RepoSpend keeps results in server memory and never sends prompts, code or transcripts to these commands. The subscription policy is advisory.

Once the open page has its data, the dashboard asks for the Cost lab, Efficiency and RTK reports for the same dates and filters, one at a time. Their scans give way to any page you open, and changing the dates or filters stops the ones no longer needed. The optional global RTK report still runs only when you ask for it.

Efficiency associates recognised Codex and Claude tool events with the following timed request in that transcript, falling back to the final request. Matching read ranges and shell commands use local fingerprints. Files may have changed between reads. Cross-client overlap does not establish redundant work. Compaction and command-failure counts on Codex cover whole matched sessions. Retry totals use distinct Antigravity retry usage after normal deduplication. Other clients may not expose retries. A cache drop is a reason to investigate, never a guaranteed saving.

RTK reads a private SQLite snapshot of the standard local history database. Repository and date filters apply to the primary tables. Gross reduction follows the RTK 1.3 rule of excluding commands above 7,500 input tokens and ignoring negative reductions. Signed reduction includes expansions. Linked recalls require a unique eligible origin in the same project and period. Other recoveries are shown separately. Command and hook matches within three seconds are inferred only when unique in both directions. The optional global report from the installed CLI ignores filters. Its command rankings can include oversized commands.

## Weekly reports and model benchmarks

Cost lab uses the same filtered analysis records for Weekly changes and Markdown. The two contiguous seven-day windows exclude their lower bounds and include their upper bounds. Date-only end filters use the end of that UTC day. The selected start is ignored. Usage without a request timestamp can fall back to the session start. A session with activity in both windows counts once in each. Dated sessions without usage count separately and contribute no price. The export omits an exclusion count because scans can discard undated sessions before analysis. Where the client provides less detail, a model slice or session total counts as an aggregate, apart from recorded requests. Cache share divides recorded cached input by total input. Driver rows rank by absolute known cost change, with token change as a tie-breaker. Each driver lists its requests per week by pricing status (exact, inherited, custom rate, assumed rate, free, unpriced), then its aggregates. Costs with unpriced requests read as a known subtotal, a week with nothing priced reads "Not priced", and a change is shown only when both weeks are complete. The preview lists up to three anonymous groups per dimension. Group numbering is local to one report.

The Value Index uses the 22 December 2026 Artificial Analysis snapshot (Intelligence Index v5.1, 76 configurations across 23 models) from [RepoSpend’s public index](https://repospend.com/value-index#method). Refresh `apps/web/src/value-snapshot.ts` from the matching RepoSpendWeb file, which RepoSpendWeb owns, copy it unchanged, update the date, examples and coverage tests together, and verify scores against the website. The 13 December rows used v5.0.2 and are not directly comparable; their archive, `value-snapshot-2026-12-13.ts`, exists only in RepoSpendWeb. Claude 5.5, 5.6 and Fable rows are the published Default Fallback configurations. Code and Terminal must each reach 30% to rank. Performance uses 45% FrontierCode-AA 2.0, 40% Terminal-Bench 4.1 and 15% AutomationBench-AA. Balanced subtracts five times log2 of USD per Intelligence Index task. Budget subtracts eight times that logarithm. Effort labels come from the benchmark or recorded request. No effort is inferred for an unknown request. The simulator uses local pricing, not benchmark task costs.
