# Codex capacity from the app server

## Context

Codex capacity came only from `rate_limits` events in local session logs. Codex writes those only while a session runs, so after idle time the reading passed 30 minutes and Capacity showed it as stale even though the account was fine.

## Decision

Each real Capacity refresh (page open, every minute while open, the refresh button) starts `codex app-server` over stdio and sends only `initialize`, `initialized` and `account/rateLimits/read`. No thread or model request is made, and RepoSpend never reads Codex credentials. The check is bounded to 12 seconds and 256 KiB of stdout, stderr is ignored, and the process is closed after the answer or failure. It shares the existing 30-second cooldown and is never run by plain GET reads, other views or the demo.

Only the `codex` limit is used. Windows are labeled by duration, never by primary or secondary position, so a weekly-only plan has no short window. Failures are reported by category (missing, auth, timeout, format, command), never with the provider's message text.

The response carries one whole Codex observation. A successful live reading wins while it is current (30 minutes), even if a newer log line appears, because that line can come from another session or account. After a failed check, or once the live reading is older than 30 minutes, the newer of the previous live reading and the latest log event wins. Each keeps its original time and windows from the two sources are never combined. `codexSource` tells the page which one it is showing.

## Consequences

Capacity stays current while it is open. A failed live check falls back honestly to log readings, which can belong to an earlier sign-in. The app server may update Codex's own local state, like the Claude and Antigravity CLIs. RepoSpend starts `codex` directly without a shell. On Windows, an npm install that only provides a `codex.cmd` shim cannot be started this way; Capacity reports the Codex executable as unavailable and asks the user to check PATH for `codex.exe`. The e2e server answers `codex app-server` with a fake process, so tests never run the real CLI.
