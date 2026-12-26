# Cached reports and session titles

Efficiency is small, but it used to wait for the full dashboard response. It now loads independently. Filter controls come from `/api/dashboard?optionsOnly=1`, which returns sources, repos, models and apps without sessions. The full dashboard sends each session once at the top level; the browser regroups sessions under repos.

The server memoizes derived dashboard and efficiency results per scan object, so they expire with the scan cache, a rescan, a configuration change or a cache clear. The browser keeps up to six reports in memory, keyed by the exact query and a refresh generation. A report is fresh for a minute and is then shown while it revalidates. Concurrent requests for the same key are shared, a late response from an older generation is dropped, and a failed refresh keeps the last good result. Nothing is persisted. Since December 26, 2026 the reports for the selected scope are prepared ahead (see `2026-12-26-prepared-reports-and-shared-capacity.md`).

Session titles can be whole prompts thousands of characters long. Lists show a cleaned preview clamped to two lines and use a short session ID to separate untitled or duplicate titles. Session detail keeps the full original title behind a disclosure, and CSV exports keep the full title. Only paired or attributed tags are stripped, so code such as `Promise<void>` stays, and search also matches the raw title.

On Efficiency, search fetches the sessions for the current scope only after someone types, so the first report never waits for the session list.
