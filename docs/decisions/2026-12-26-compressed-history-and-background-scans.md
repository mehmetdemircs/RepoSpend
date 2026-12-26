# Compressed Codex history and background scans

## Context

Codex compresses rollouts to `.jsonl.zst` after about a week. RepoSpend read only `.jsonl`, and the database often still named the old path, so older sessions lost their request detail. A large history can hold thousands of compressed files, and some expand past the longest string Node can hold.

## Decision

- Transcripts stream line by line through the same token and friction collectors as plain files. Native `node:zlib` Zstandard is detected at run time. No package is added, and older Node versions get a warning with the version to install.
- When several files hold one session, the most complete copy counts. Newer is not better: Codex can leave a partial copy behind. Archived copies compete too. A copy under another name joins its database thread or its other copies by the session ID inside, also from the archive. An archived file that matches neither is never listed. Copies are compared before the date range applies, and a recent change to any of them, active or archived, is enough to look at them all. An intact copy always beats a damaged compressed one, with a warning, because tokens decoded before the damage cannot be checked. Without an intact copy, the most complete damaged one counts as partial.
- Recorded activity decides which date range a session belongs to, because its SQLite row can lag. Compression refreshes file times, so a compressed session behind an older row is read before it is ruled out. A file untouched since the range began is read only when its name hides its session or it is another copy of one in the range. Files named after another session stay unread, so one wrongly named after a different session is found only by a longer scan.
- Parse errors store a line number and a fixed code. JSON parser messages quote the text they failed on, which can be part of a prompt.
- Claude Code transcripts are cached per file, before usage is deduplicated across files, so copied sessions still count once. A changed file replaces its entry. The entry stores fingerprints instead of tool arguments, and line positions instead of prompt and title text.
- A scan can use up to four helper workers to fill the parse cache.
- Stopping a worker skips its cleanup, so each scan gets one private temporary folder that the main thread removes once its workers have ended or the process exits.
- Cache entries live in a folder per source file, and a write removes the older ones. Entries for deleted transcripts stay until the cache is cleared.
- Every result passes through the same date filter, so its counts do not depend on which scan answered it. Copilot, Gemini CLI, Antigravity and Cursor files are never skipped by modified time, because one session can span several and an unreadable file has no session to date it. A Codex subagent's parent is read when it is outside the range, only to name the app. Warnings about damaged Codex copies and the Claude service tier are derived from the sessions left in the range.
- A read receives its scan directly instead of looking it up again, so a settings change in between cannot force a second, less capable scan.
- After a report loads, the other reports for the same scope are prepared (see `2026-12-26-prepared-reports-and-shared-capacity.md`). A report the user opens takes priority.
- A finished scan is reused for any narrower date range while it is fresh. Settings, pricing, cache and refresh actions discard it.
- Capacity has no cooldown. Concurrent requests share one check per provider, plain reads return the last readings at once, and each provider keeps its own observed time.

## Consequences

The first scan after an update parses compressed history once and is slower. Later scans use the cache. The first short range also reads older sessions that were compressed during it. A Claude Code message copied into a resumed session keeps the same tokens, cost and session ID in every range. Its message count and duration can differ when a range starts partway through a day. Failed reads are not cached, so they are retried. Every Copilot, Gemini CLI, Antigravity and Cursor file is read on each scan, whatever the range. A killed process (SIGKILL) can still leave its temporary folder. Lines over 256 MB are skipped and reported.
