# Prepared reports and shared capacity

## Context

Cost lab, Efficiency and RTK started loading only when opened. An early fix scanned the last 31 days in the background, which often missed the dates and filters on screen. Capacity was checked only while its page was open, so other pages showed old readings.

## Decision

- Once the open page has its data, the browser requests the real Cost lab, Efficiency and RTK reports for exactly the selected scope, one at a time. The only history read outside it is the two weeks Weekly changes compares. The saved or default comparison is settled first, so its simulation is ready too.
- Preparation and pages build the same request keys and share the same in-memory caches. A page that opens early joins the request in flight and tells the server once (`POST /api/reports/opened` with the request's random ID). The server then treats that request as an open page: other tabs no longer stop its scan, and no report is requested or calculated twice. The two requests can arrive in either order, so an ID the server does not know yet is kept for a minute, at most 32 at a time. A scope change or rescan drops every request for the old scope, prepared or opened. Switching pages drops none.
- These requests carry `X-RepoSpend-Priority: background`. The server runs their scans last, hands one to a page it covers, stops one when a page needs something else, and drops it when the browser disconnects. Opened reports, dashboards and exports are dropped the same way. The scan itself stops half a second later unless another request can use it, because a changed filter often needs the same one.
- Prepared results are fresh for a minute. After that they stay visible with their time and update when opened, not on a timer.
- Cost lab renders from its own report without waiting for the dashboard. A filter change or rescan withdraws its old result, including the weekly export, but keeps the tabs, rate choice and picked models in place. A new comparison or rate choice keeps the last one, labelled, with export off until it updates.
- An unreadable RTK history counts as a failed refresh, so the last report stays with its time.
- One app-level store checks Capacity when the dashboard opens, every minute on any page and on manual refresh. Automatic checks carry the same background header, so the server answers one with its last readings when any tab checked within 55 seconds. A manual one always runs, shares only the providers still being asked, and restarts the minute. An older check that answers after a newer one is ignored. The demo and CLI reports never check providers. The global RTK report stays manual.

## Consequences

Provider tools run every minute while a dashboard tab is open. Every scope change also costs the reports nobody may open. Cost analysis and RTK reads run on the server's main thread, so a prepared one can briefly delay a click.
