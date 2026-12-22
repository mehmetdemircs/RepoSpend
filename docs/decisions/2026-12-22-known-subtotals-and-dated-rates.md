# Known subtotals stay visible; bundled rates follow published dates

## Context

One unpriced request used to make a whole session's cost unknown, which hid money RepoSpend could price. Weekly changes subtracted known amounts even when a week had missing prices. Bundled rates also waited for a release when a provider had already published a dated change.

## Decision

- `estimatedCostUsd` is the known subtotal and `unpricedTokens` is what it leaves out. Every group sums both through `addCostCoverage`. Cost is undefined only when nothing was priced.
- A subtotal is never presented as a total: labels say "Known $X", statistics use fully priced sessions, and weekly changes are withheld unless both weeks are complete.
- Current pricing applies published dated changes to bundled rows from their start date. Saved rows never change, and direct-API-only changes skip GitHub Copilot. This replaces the earlier rule that current rates ignore the clock. Historical pricing still goes by request date.
- A rate limited to one platform is not assigned when local records cannot show the platform. Opus 5.6 fast mode ships as a reference card only.

## Consequences

- New cost views must read the gap with the cost, through `costLabel` or `unpricedTokensOf`.
- The daily pricing check fails on a changed rate for a reviewed model ID. A dated change already in the dataset is a note, not a failure.
