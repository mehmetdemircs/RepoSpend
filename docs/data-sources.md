# Data Sources

Usage scans read local files without modifying them. An explicit Capacity refresh can run Claude Code and Antigravity usage commands that contact providers and update their own local state.

## Codex

RepoSpend reads Codex data from:

- `~/.codex/state_5.sqlite`
- `~/.codex/sessions`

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
and reasoning as separate buckets. Free or gateway-only models without a price
card stay visible with unknown cost.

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

The Settings page includes a reset action for RepoSpend-owned files under
`~/.repospend/`. It does not delete or edit anything under source client paths
such as `~/.codex`, `~/.claude`, `~/.copilot`, `~/.gemini`, `~/.local/share/opencode`, or Cursor
storage directories.

## Capacity, efficiency and RTK

Capacity checks the latest quota event found in the last 256 KiB of up to 32 recently modified Codex rollouts. This may be an earlier account or an incomplete window. The page marks observations older than 30 minutes stale. Expired readings do not reset to 100%. Explicit refresh runs the installed Claude Code and Antigravity usage commands. They may contact their providers. RepoSpend checks Claude subscription sign-in first, keeps results in server memory and never sends transcripts to these commands. The subscription policy is advisory.

Efficiency associates recognised Codex and Claude tool events with the following timed request in that transcript, falling back to the final request. Matching read ranges and shell commands use local fingerprints. Files may have changed between reads. Cross-client overlap does not establish redundant work. Compaction and command-failure counts on Codex cover whole matched sessions. Retry totals use distinct Antigravity retry usage after normal deduplication. Other clients may not expose retries. A cache drop is a reason to investigate, never a guaranteed saving.

RTK reads a private SQLite snapshot of the standard local history database. Repository and date filters apply to the primary tables. Gross reduction follows the RTK 1.3 rule of excluding commands above 7,500 input tokens and ignoring negative reductions. Signed reduction includes expansions. Linked recalls require a unique eligible origin in the same project and period. Other recoveries are shown separately. Command and hook matches within three seconds are inferred only when unique in both directions. The optional global report from the installed CLI ignores filters. Its command rankings can include oversized commands.
