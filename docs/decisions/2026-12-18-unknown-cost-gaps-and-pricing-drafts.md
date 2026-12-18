# Unknown cost stays unknown in charts; pricing drafts outlive refreshes

## Context

The full 14-page review found that Overview and repo cost timelines turned unpriced days into $0, which made missing pricing look like free activity and pulled averages down. Category axes also spaced Nov 20 and Dec 8 like consecutive days. In Settings, every dashboard refresh replaced the pricing draft with the saved table, and a failed save threw without telling the user.

## Decision

- Timeline buckets carry `null` cost when sessions ran but none were priced. Charts draw a gap, and tooltips say "Not priced". Partially priced buckets show their known cost with an "unpriced sessions" note. Peak and average use priced buckets only.
- Day timelines fill empty calendar days with real zeros, so the axis spacing is honest. Hour timelines stay active-only and say so.
- The pricing draft is `null` until the user edits it. The editor shows the saved table while the draft is `null`, so a refresh can never overwrite edits. Save clears the draft only when the draft is unchanged since the save started. A failed save keeps the draft and shows the error beside Save. While edits are unsaved, a browser reload asks first.

## Consequences

- Any new cost chart must keep `undefined` cost as a gap, never `?? 0`.
- Tests cover null, partial and filled days in `repoDailyBreakdown`, draft diffing in `changedPricingModels`, and refresh, navigation, failed-save and reload behaviour in the E2E run.
