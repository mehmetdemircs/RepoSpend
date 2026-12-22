import { demoNow, apiFetch } from "./demo";
import React from "react";
import { ExternalLink } from "lucide-react";
import type { CapacityReport, CapacityWindow, EfficiencyResponse, Reduction, ReductionReport } from "@repospend/types";
import { compactNumber, costLabel, count, money } from "./format";
import { createReportCache } from "./report-cache";

function useReport<T>(url?: string) {
  const [data, setData] = React.useState<T | null>();
  const [error, setError] = React.useState(false);
  React.useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    apiFetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw Error();
        const result = await response.json();
        if (!controller.signal.aborted) setData(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [url]);
  return { data, error, setData };
}

function Message({ error = false, children }: { error?: boolean; children?: React.ReactNode }) {
  return (
    <p className="panel mt-4 p-4 text-sm" role="status">
      {error ? "Could not read this report. Refresh to retry." : (children ?? "Reading local data…")}
    </p>
  );
}
function Panel({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <section className="panel min-w-0 p-4">
      <h2 className="mb-3 font-semibold">{title}</h2>
      {children}
      {note && <p className="mt-3 text-xs leading-relaxed text-slate-500">{note}</p>}
    </section>
  );
}
function Stats({ rows }: { rows: [string, string | number][] }) {
  return (
    <dl className="grid grid-cols-2 gap-4 xl:grid-cols-4">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs text-slate-500">{k}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">{v.toLocaleString()}</dd>
        </div>
      ))}
    </dl>
  );
}
function Table({ cols, rows, empty = "No matching observations." }: { cols: string[]; rows: (string | number)[][]; empty?: string }) {
  if (!rows.length) return <p className="report-empty">{empty}</p>;
  return (
    <div className="report-grid">
      <table className="report-table w-full text-sm">
        <thead>
          <tr>
            {cols.map((col) => (
              <th className="px-2 py-2 text-left" key={col}>
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td className="px-2 py-2 tabular-nums" key={j}>
                  <span className="report-label" aria-hidden="true">{cols[j]}</span>
                  {cell.toLocaleString()}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function resetLabel(reset: number | null, now: number) {
  if (reset === null) return "Time unknown";
  const minutes = Math.ceil((reset - now) / 60000);
  if (minutes <= 0) return "Refresh required";
  const days = Math.floor(minutes / 1440),
    hours = Math.floor(minutes / 60) % 24;
  return [days && days + "d", hours && hours + "h", !days && minutes % 60 && (minutes % 60) + "m"].filter(Boolean).join(" ");
}

function useClock(interval = 15000) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(timer);
  }, [interval]);
  return now;
}
function current(w: CapacityWindow, now: number) {
  return (w.reset === null || w.reset > now) && now - w.observed <= 1800000 && now >= w.observed - 60000;
}
const claudeErrors: Record<NonNullable<CapacityReport["claudeFailure"]>, string> = {
  environment: "Claude API credentials or a custom endpoint prevent subscription checks.",
  timeout: "Claude timed out. Retry the refresh.",
  auth: "Check your Claude CLI subscription sign-in.",
  format: "Couldn’t read the Claude CLI response.",
  missing: "Claude CLI not found. Check your PATH.",
  command: "Claude CLI failed. Retry the refresh.",
};
const codexErrors: Record<NonNullable<CapacityReport["codexFailure"]>, string> = {
  timeout: "Codex app server timed out. Retry the refresh.",
  auth: "Sign in to Codex with ChatGPT to read live limits.",
  format: "Couldn’t read the Codex app server response.",
  missing: "Codex executable unavailable. Check PATH (on Windows, use codex.exe).",
  command: "Codex app server failed. Retry the refresh.",
};

export function Balance({ w, now, failed, logged = false }: { w: CapacityWindow; now: number; failed: boolean; logged?: boolean }) {
  const fresh = !failed && current(w, now);
  const expires = w.reset !== null && w.reset > now && w.reset - now <= 3600000;
  const pct = Number(w.remaining.toFixed(1));
  return (
    <div className="balance">
      <div>
        <span>{w.window}</span>
        <strong>{fresh ? pct + "% left" : "Unknown"}</strong>
      </div>
      {fresh && (
        <progress
          className={pct < 20 ? "low" : ""}
          aria-label={w.provider + " " + w.pool + " " + w.window + " remaining"}
          max={100}
          value={w.remaining}
        />
      )}
      {fresh ? (
        <small className={expires ? "soon" : ""}>
          {w.reset === null ? (
            "Reset time unknown"
          ) : (
            <>
              Resets in {resetLabel(w.reset, now)} ·{" "}
              {new Date(w.reset).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}
            </>
          )}
        </small>
      ) : (
        <small>
          {/* A session-log fallback is labeled with its own time, never as stale or live. */}
          {logged ? `Last logged ${pct}% · ${observedLabel(w.observed)}` : `Last reading ${pct}%`} ·{" "}
          {w.reset !== null && w.reset <= now ? "Reset passed" : failed ? "Refresh failed" : logged ? "Refresh to update" : "Over 30 min old · refresh to update"}
        </small>
      )}
    </div>
  );
}
const providers = ["Codex", "Claude Code", "Antigravity"];
// Codex reports its own failure. Any reading kept after a failed check is shown only as a labeled prior reading.
export function providerFailed(data: CapacityReport | null | undefined, provider: string): boolean {
  return !!data && (data.failed.includes(provider) || (provider === "Codex" && data.codexFailure !== undefined));
}
function primary(rows: CapacityWindow[], provider: string) {
  return rows.filter(
    (w) =>
      w.provider === provider &&
      (provider === "Antigravity"
        ? w.pool.toLowerCase() === "gemini models"
        : ["account", "all models"].includes(w.pool.toLowerCase())),
  );
}

const observedLabel = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** Headline over every current pool of providers whose check did not fail. The pool is named when a provider reports several. */
export function capacityHeadline(data: CapacityReport, now: number) {
  const rows = data.windows.filter((w) => current(w, now) && !providerFailed(data, w.provider));
  const pools = (provider: string) => new Set(data.windows.filter((w) => w.provider === provider).map((w) => w.pool)).size;
  const label = (w: CapacityWindow) => `${w.provider}${pools(w.provider) > 1 ? " " + w.pool : ""} ${w.window.toLowerCase()}`;
  const tightest = [...rows].sort((a, b) => a.remaining - b.remaining)[0];
  const next = rows.filter((w) => w.reset !== null).sort((a, b) => a.reset! - b.reset!)[0];
  return {
    tightest: tightest && { label: label(tightest), remaining: Number(tightest.remaining.toFixed(1)) },
    next: next && { label: label(next), reset: next.reset! },
    readCount: providers.filter((provider) => rows.some((w) => w.provider === provider)).length,
  };
}

export function CapacityStrip({ onOpen }: { onOpen: () => void }) {
  const { data, error } = useReport<CapacityReport>("/api/capacity");
  const clock = useClock();
  const now = demoNow ?? clock;
  if (data === null && !error) return null;
  // This strip only reads saved readings; provider checks run on the Capacity page.
  return (
    <section className="panel capacity-strip" aria-label="Weekly capacity">
      <span>
        <strong>Weekly capacity</strong>
        <button type="button" className="text-button" onClick={onOpen}>
          {demoNow ? "Sample account" : "Account-wide"} · View all{"\u00a0"}→
        </button>
      </span>
      {providers.map((provider) => {
        const w = primary(data?.windows ?? [], provider).find((w) => w.window === "Weekly");
        const known = w && current(w, now) && !providerFailed(data, provider);
        return (
          <span key={provider}>
            <span>{provider === "Antigravity" ? "Antigravity · Gemini" : provider}</span>
            <strong className={known ? "" : "is-muted"}>
              {known
                ? Number(w.remaining.toFixed(1)) + "% left"
                : error
                  ? "Unavailable"
                  : data === undefined
                    ? "Loading…"
                    : providerFailed(data, provider)
                      ? "Check failed"
                      : w
                        ? <button type="button" className="text-button" onClick={onOpen} aria-label={`${provider} reading expired. Refresh on Capacity`}>Expired · Refresh on Capacity</button>
                        : <button type="button" className="text-button" onClick={onOpen} aria-label={`Check ${provider} on Capacity`}>Check on Capacity</button>}
            </strong>
            {known && <progress aria-label={provider + " weekly remaining"} max={100} value={w.remaining} />}
          </span>
        );
      })}
    </section>
  );
}

export function SubscriptionPolicy() {
  const [route, setRoute] = React.useState("included");
  return (
    <Panel
      title="Subscription only"
      note="This advisory check cannot change provider settings, check your billing method or prevent charges in other apps."
    >
      <p className="text-sm">
        Use included quota at Standard speed. Paid APIs, boosted speeds, manual resets and overage are excluded.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label>
          Check a usage option{" "}
          <select className="button" value={route} onChange={(e) => setRoute(e.target.value)}>
            <option value="included">Included · Standard</option>
            <option value="api">Paid API</option>
            <option value="boost">Boosted speed</option>
            <option value="reset">Manual reset</option>
            <option value="overage">Overage</option>
          </select>
        </label>
        <strong role="status">{route === "included" ? "Requires confirmed quota" : "Excluded by policy"}</strong>
      </div>
    </Panel>
  );
}

function UsageLink({ href, label }: { href: string; label: string }) {
  return (
    <a className="usage-link" href={href} target="_blank" rel="noopener noreferrer">
      {label}
      <ExternalLink size={14} aria-hidden="true" />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function Capacity() {
  // Local visits skip the plain read: the refresh below returns the same report, so no stale GET can land after it.
  const { data: loaded, error, setData } = useReport<CapacityReport>(demoNow ? "/api/capacity" : undefined);
  const clock = useClock(1000);
  const now = demoNow ?? clock;
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const pending = React.useRef<AbortController>();
  const refresh = React.useCallback(async () => {
    if (pending.current) return;
    const controller = (pending.current = new AbortController());
    setBusy(true);
    setFailed(false);
    try {
      const res = await apiFetch("/api/capacity", { method: "POST", headers: { "X-RepoSpend-Refresh": "usage" }, signal: controller.signal });
      if (!res.ok) throw Error();
      const report = await res.json();
      if (!controller.signal.aborted) setData(report);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (pending.current === controller) {
        pending.current = undefined;
        setBusy(false);
      }
    }
  }, [setData]);
  React.useEffect(() => {
    if (demoNow) return;
    void refresh();
    const timer = setInterval(refresh, 60000);
    return () => {
      clearInterval(timer);
      pending.current?.abort();
      pending.current = undefined;
    };
  }, [refresh]);
  if (demoNow && (error || !loaded))
    return <Message error={error}>{loaded === null ? "Capacity is unavailable in demo mode." : undefined}</Message>;
  // Local visits show controls and the provider disclosure while the first check runs.
  const data: CapacityReport = loaded ?? { copilotDetected: false, cursorEnabled: false, refreshAvailableAt: 0, failed: [], windows: [], unavailable: [] };
  const wait = Math.max(0, Math.ceil((data.refreshAvailableAt - now) / 1000));
  // Lead with the tightest current allowance in any pool; after a failed refresh it comes from the previous readings.
  const headline = capacityHeadline(data, now);
  const { tightest, readCount } = headline;
  const next = failed ? undefined : headline.next;
  return (
    <div className="mt-4 grid gap-4">
      <section className="panel capacity-banner">
        <div>
          <small>{readCount ? `${readCount} of ${providers.length} providers read` : "Account-wide quota"}</small>
          <h2>
            {tightest
              ? `${tightest.label} · ${tightest.remaining}% left`
              : busy ? "Checking provider readings…" : "No current provider readings"}
          </h2>
          {tightest ? (
            <p className="capacity-banner-detail">
              {failed ? "Previous reading · refresh failed" : next ? `Next reset · ${next.label} in ${resetLabel(next.reset, now)}` : "Reset time not recorded"}
            </p>
          ) : null}
        </div>
        {demoNow ? <strong>Simulated limits</strong> : <button className="button active-button capacity-refresh" type="button" disabled={busy || wait > 0} onClick={refresh}>
          {busy ? "Checking…" : wait ? `Refresh available in ${wait}s` : "Refresh provider usage"}
        </button>}
      </section>
      <p className="scope-note">
        {demoNow ? "Simulated limits for a sample account. No real tools or accounts are checked. Reset times are frozen at the end of the demo week." : <>Subscription only · Account-wide, so filters don’t apply. We check your subscription limits when you open this page, every minute while it’s open
        and when you refresh. Your signed-in tools may contact their providers. No AI responses are requested. Your prompts and code stay on your computer.</>}
      </p>
      {failed && <p role="alert" className="panel notice-warning">{loaded ? "Refresh failed. Showing previous observations." : "Refresh failed. Use Refresh provider usage to retry."}</p>}
      <div className="panel quota-list">
        {providers.map((provider) => {
          const rows = primary(data.windows, provider);
          const other = data.windows.filter((w) => w.provider === provider && !rows.includes(w));
          const observed = rows[0]?.observed ?? other[0]?.observed;
          const logged = provider === "Codex" && data.codexSource === "log";
          return (
            <section key={provider} className="quota-provider">
              <div>
                <h2>{provider}</h2>
                {provider === "Antigravity" && <small>Gemini models</small>}
                {observed && (
                  <small>
                    Observed{" "}
                    {new Date(observed).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </small>
                )}
                {!demoNow && provider === "Codex" && data.codexSource && (
                  <small>{data.codexSource === "app-server" ? "Source · Codex app server" : "Source · local session log, may be an earlier sign-in"}</small>
                )}
                {!demoNow && provider === "Codex" && <UsageLink href="https://chatgpt.com/settings/usage?tab=overview" label="Codex usage" />}
                {!demoNow && provider === "Claude Code" && <UsageLink href="https://claude.ai/settings/usage" label="Claude usage" />}
                {!demoNow && provider === "Antigravity" && (
                  <UsageLink href="https://antigravity.google/docs/settings/" label="How to check quota" />
                )}
                {providerFailed(data, provider) && (
                  <p role="status" className="soon">
                    {provider === "Claude Code" && data.claudeFailure
                      ? claudeErrors[data.claudeFailure]
                      : provider === "Codex" && data.codexFailure
                        ? codexErrors[data.codexFailure]
                        : "Refresh failed · check CLI sign-in or retry"}
                    {observed && " · earlier data only"}
                  </p>
                )}
              </div>
              {!rows.length?<div className="quota-empty"><strong>No account reading</strong>
                <small>{providerFailed(data, provider) ? "Fix the issue above, then refresh" : "Refresh provider usage to check limits"}</small></div>:["short", "weekly"].map((kind) => {
                const list = rows.filter((w) => (w.window === "Weekly") === (kind === "weekly"));
                return (
                  <div key={kind}>
                    {list.length ? (
                      list.map((w) => <Balance key={w.window} w={w} now={now} failed={failed || providerFailed(data, provider)} logged={logged} />)
                    ) : (
                      <div className="quota-empty">
                        <strong>{kind === "short" ? "Short window" : "Weekly"}</strong>
                        <small>{provider === "Codex" && data.codexSource === "app-server" ? "Not reported for this account" : "No report · try refresh"}</small>
                      </div>
                    )}
                  </div>
                );
              })}
              {!!other.length && (
                <details className="quota-other">
                  <summary>Other limits · {[...new Set(other.map((w) => w.pool))].join(", ")}</summary>
                  {other.map((w) => (
                    <div key={w.pool + w.window}>
                      <strong>{w.pool}</strong>
                      <Balance w={w} now={now} failed={failed || providerFailed(data, provider)} logged={logged} />
                    </div>
                  ))}
                </details>
              )}
            </section>
          );
        })}
      </div>
      {!demoNow && (data.copilotDetected || data.cursorEnabled) && (
        <nav aria-label="Other provider accounts" className="flex flex-wrap gap-x-5">
          {data.copilotDetected && <UsageLink href="https://github.com/settings/billing" label="Copilot billing" />}
          {data.cursorEnabled && <UsageLink href="https://cursor.com/dashboard/usage" label="Cursor usage" />}
        </nav>
      )}
      <details className="panel more-charts">
        <summary>How fresh are these readings?</summary>
        <p className="scope-note">
          After 30 minutes or a reset, the current balance becomes unknown until the next refresh. A successful Codex app server
          reading is kept for 30 minutes. After a failed check, Codex shows the newer of that reading and the latest local session
          log at its original time; a log may belong to another sign-in. All
          providers reuse readings for 30 seconds. A check may also update the signed-in tools’ own local data. See Settings → Subscriptions for policy
          details.
        </p>
      </details>
    </div>
  );
}
const efficiencyReports = createReportCache<EfficiencyResponse | null>(async (url) => {
  const response = await apiFetch(url);
  if (!response.ok) throw Error(String(response.status));
  return response.json();
});

/** Shows the last result for this exact scope at once and refreshes it in place when it is over a minute old. */
function useCachedReport<T>(cache: ReturnType<typeof createReportCache<T>>, url: string, generation: unknown) {
  type State = { url: string; generation: unknown; data: T | undefined; at: number | undefined; busy: boolean; error: boolean };
  const fromCache = (): State => {
    const hit = cache.read(url, generation);
    return { url, generation, data: hit?.data, at: hit?.at, busy: !hit || hit.stale, error: false };
  };
  const [stored, setState] = React.useState(fromCache);
  // State from another scope or generation is ignored during render, so its numbers never paint for this one.
  const state = stored.url === url && stored.generation === generation ? stored : fromCache();
  const [attempt, retry] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    const hit = cache.read(url, generation);
    setState({ url, generation, data: hit?.data, at: hit?.at, busy: !hit || hit.stale, error: false });
    if (hit && !hit.stale) return;
    let live = true;
    cache.load(url, generation).then(
      (data) => live && setState({ url, generation, data, at: Date.now(), busy: false, error: false }),
      () => live && setState((current) => ({ ...current, busy: false, error: true })),
    );
    return () => {
      live = false;
    };
  }, [cache, url, generation, attempt]);
  return { data: state.data, at: state.at, busy: state.busy, error: state.error, retry };
}

function ReportStatus({ at, busy, error, retry }: { at?: number | undefined; busy: boolean; error: boolean; retry: () => void }) {
  const time = at ? new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "";
  return (
    <p className={"report-status" + (error ? " is-error" : "")} role="status">
      {error ? (
        <>
          Couldn’t update · showing results from {time}.{" "}
          <button type="button" className="text-button" onClick={retry}>Retry</button>
        </>
      ) : busy ? (
        <>Updating · showing results from {time}</>
      ) : (
        <>Updated {time}</>
      )}
    </p>
  );
}

function Section({ title, summary, quiet = false, children }: { title: string; summary: string; quiet?: boolean; children: React.ReactNode }) {
  return (
    <details className="panel more-charts report-section" open={!quiet}>
      <summary>
        <span>{title}</span> <small>{summary}</small>
      </summary>
      {children}
    </details>
  );
}

const share = (part: number, whole: number) => (whole > 0 ? ` (${((100 * part) / whole).toFixed(1)}%)` : "");

/** First visit after a scan: say what is happening and how long it may take, instead of a bare spinner line. */
function EfficiencyLoading() {
  const [seconds, setSeconds] = React.useState(0);
  React.useEffect(() => {
    const timer = window.setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="panel efficiency-loading mt-4 p-4" role="status" aria-busy="true">
      <h2 className="text-base font-semibold">Building the efficiency report</h2>
      <p className="mt-1 text-sm text-slate-400">
        RepoSpend is reading local transcripts on this computer for repeated actions, large tool results, tool errors and cache gaps.
        A first visit after a scan can take 10–20 seconds on large histories; later visits reuse the result.
      </p>
      {/* The timer is visual only so screen readers hear the status once, not every second. */}
      <p className="mt-2 text-xs text-slate-500" aria-hidden="true">{seconds > 0 ? `Working · ${seconds}s` : "Working…"}</p>
      <div className="signal-grid efficiency-loading-cards mt-3" aria-hidden="true">
        {["Large tool results", "Repeated actions", "Tool errors", "Possible cache gaps"].map((label) => (
          <div className="signal efficiency-loading-card" key={label}><span>{label}</span><strong>—</strong></div>
        ))}
      </div>
    </div>
  );
}

export function Efficiency({ query, generation, onOpenSession }: { query: string; generation: unknown; onOpenSession: (id: string) => void }) {
  const { data, at, busy, error, retry } = useCachedReport(efficiencyReports, "/api/efficiency?" + query, generation);
  if (data === undefined)
    return error ? (
      <p className="panel mt-4 p-4 text-sm" role="alert">
        Could not read the efficiency report.{" "}
        <button type="button" className="text-button" onClick={retry}>Retry</button>
      </p>
    ) : (
      <EfficiencyLoading />
    );
  if (data === null) return <Message>Efficiency is unavailable in demo mode.</Message>;
  const e = data.efficiency,
    c = data.cache.totals;
  if (!e) return <Message>No efficiency details in this data source.</Message>;
  const signals = [
    { key: "large", n: e.largeResults, label: "Large tool results", tip: "Request narrower output or fewer lines." },
    {
      key: "repeats",
      n: e.repeatedReads + e.duplicateCommands,
      label: "Repeated actions",
      tip: "Check whether unchanged reads or commands can be reused.",
    },
    { key: "errors", n: e.toolErrors, label: "Tool errors", tip: "Inspect the session before repeating a failed step." },
    { key: "drops", n: e.reuseDrops, label: "Possible cache gaps", tip: "Check whether the prefix changed or expired." },
  ] as const;
  const found = signals.filter((item) => item.n > 0);
  const effortTokens = e.efforts.reduce((sum, row) => sum + row.tokens, 0);
  const effortKnown = e.efforts.some((row) => row.effort && row.effort !== "Unknown" && row.effort !== "unknown");
  return (
    <div className="mt-4 grid gap-4">
      <div className="report-head">
        {!demoNow && <ReportStatus at={at} busy={busy} error={error} retry={retry} />}
        <p className="scope-note">
          {e.tracked.toLocaleString()} requests with transcript evidence
          {e.opaqueCalls ? ` · ${e.opaqueCalls.toLocaleString()} unresolved Codex wrappers` : ""}. Counts are partial and
          repetition can be intentional.
        </p>
      </div>
      {found.length ? (
        <div className="signal-grid">
          {found.map((item) => {
            const examples = e.evidence
              .filter((row) => row[item.key] > 0)
              .sort((a, b) => b[item.key] - a[item.key])
              .slice(0, 5);
            return (
              <section className="panel signal" key={item.key}>
                <h2>{item.label}</h2>
                <strong>{item.n.toLocaleString()}</strong>
                <p>{item.tip}</p>
                {examples.length ? (
                  <details>
                    <summary>Review {examples.length === 1 ? "session" : `top ${examples.length} sessions`}</summary>
                    {examples.map((row, i) => (
                      <button type="button" key={i} className="evidence-link" onClick={() => onOpenSession(row.id)}>
                        <span>
                          {row.repo} · {row.client} · {row.id.slice(-6)}
                        </span>
                        <b>{row[item.key]} →</b>
                      </button>
                    ))}
                  </details>
                ) : (
                  <p>No session examples in available records.</p>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <section className="panel report-empty-state">
          <h2>{e.tracked ? "No efficiency signals in this scope" : "No transcript evidence yet"}</h2>
          <p>
            {e.tracked
              ? `No large results, repeated actions, tool errors or cache gaps in ${count(e.tracked, "request")} with transcript evidence. Requests without transcript detail are not checked.`
              : "These filters match no requests with transcript detail. Widen the date range or clear agent and model filters."}
          </p>
        </section>
      )}
      <Section
        title="Cache economics"
        summary={c.inputTokens ? `${(c.hitRate * 100).toFixed(1)}% of input read from cache` : "No input recorded"}
        quiet={!c.inputTokens && !c.cacheWriteTokens}
      >
        {c.inputTokens > 0 && (
          <div className="input-mix">
            <div className="ratio-line" aria-hidden>
              <i style={{ width: 100 * c.hitRate + "%", minWidth: 0 }} />
              <i style={{ width: 100 * (1 - c.hitRate) + "%", minWidth: 0 }} />
            </div>
            <p>
              Cache reads · {compactNumber(c.cachedInputTokens)} <span>Other input · {compactNumber(Math.max(0, c.inputTokens - c.cachedInputTokens))}</span>
            </p>
            <small>Writes are reported separately and may overlap other input.</small>
          </div>
        )}
        <Stats
          rows={[
            ["Read tokens", compactNumber(c.cachedInputTokens)],
            ["Write tokens", compactNumber(c.cacheWriteTokens)],
            ["Read share", c.inputTokens ? (c.hitRate * 100).toFixed(1) + "%" : "—"],
            ["Net cache-read discount (API-equivalent)", data.totals.pricedRequests ? costLabel({ estimatedCostUsd: c.netSavingsUsd, unpricedTokens: data.totals.unpricedRequests }) : data.totals.unpricedRequests ? "Not priced" : "—"],
          ]}
        />
        <p className="report-note">
          Estimated difference between cache-read and full input rates, less cache-write premiums, for priced usage only · {count(data.totals.unpricedRequests, "unpriced unit")}. It is an API-equivalent estimate, not savings on your bill. See Cost lab for rate assumptions.
        </p>
      </Section>
      <Section
        title="Context pressure"
        summary={e.comparisons ? `${e.reuseDrops} possible reuse gaps in ${count(e.comparisons, "comparison")}` : "No comparable requests"}
        quiet={!e.reuseDrops && !e.compactions && !e.largeResults}
      >
        <Stats
          rows={[
            ["Possible reuse gaps", e.comparisons ? e.reuseDrops.toLocaleString() + share(e.reuseDrops, e.comparisons) : "—"],
            ["Largest input increase", e.comparisons ? compactNumber(e.maxGrowth) : "—"],
            ["Compactions", e.compactions],
            ["Tool results over 30k characters", e.largeResults],
          ]}
        />
      </Section>
      <Section
        title="Repeated work"
        summary={e.readCount ? `${e.repeatedReads} of ${count(e.readCount, "read")} repeated` : "No recognised reads"}
        quiet={!e.repeatedReads && !e.duplicateCommands && !e.sharedReads}
      >
        <Stats
          rows={[
            ["Read actions", e.readCount],
            ["Repeat reads", e.readCount ? e.repeatedReads.toLocaleString() + share(e.repeatedReads, e.readCount) : "—"],
            ["Cross-agent reads", e.sharedReads],
            ["Other repeated commands", e.duplicateCommands],
          ]}
        />
        <Table
          cols={["Top repositories", "Repeats", "Large results", "Flagged commands"]}
          rows={e.hotspots.map((h) => [h.repo, h.repeats, h.large, h.failures])}
          empty="No repository has repeated work in this scope."
        />
      </Section>
      <Section title="Model and effort" summary={e.efforts.length ? count(e.efforts.length, "combination") : "No usage records"} quiet={!e.efforts.length}>
        <Table
          cols={effortKnown ? ["Model", "Effort", "Requests", "Tokens", "Token share"] : ["Model", "Requests", "Tokens", "Token share"]}
          rows={e.efforts.map((r) => [r.model, ...(effortKnown ? [r.effort] : []), r.requests, r.tokens, effortTokens ? ((100 * r.tokens) / effortTokens).toFixed(1) + "%" : "—"])}
          empty="No requests with usage records."
        />
        <p className="report-note">
          Counts every request with a usage record, so totals can exceed the requests with transcript evidence.{" "}
          {effortKnown ? "Unknown effort means the client did not record it." : "Effort is hidden because no client in this scope recorded it."}
        </p>
      </Section>
      <Section
        title="Failures and retries"
        summary={e.failures || e.retries ? `${count(e.failures, "flagged command")} · ${count(e.retries, "retry record")}` : "None recorded"}
        quiet={!e.failures && !e.retries && !e.clusters}
      >
        <Stats
          rows={[
            ["Flagged shell commands", e.failures],
            ["Failure clusters", e.clusters],
            ["Retry records", e.retries],
            ["Retry tokens", e.retryTokens],
          ]}
        />
        <p className="mt-3 text-sm">
          Known API-equivalent retry cost · {e.retries > e.unpricedRetries ? money(e.retryCost) : e.retries ? "Not priced" : "—"}
          {e.unpricedRetries ? ` · ${e.unpricedRetries} unpriced` : ""}
        </p>
      </Section>
      <details className="panel more-charts">
        <summary>How these signals are measured</summary>
        <ul className="method-list">
          <li>Writes without a recorded cache duration cover {c.unknownDurationWriteTokens.toLocaleString()} tokens.</li>
          <li>A possible reuse gap means cached input fell from at least 1,024 tokens to zero while input held steady or grew. Comparisons use adjacent timed requests for the same model in a session within five minutes. Cache eligibility is unknown.</li>
          <li>Fingerprints cover recognised Codex and Claude reads and shell commands. Codex wrapper calls that cannot be resolved are excluded. Tool events use the nearest following timed request, or the final one.</li>
          <li>Repeats use request times, with source order for ties and undated requests last. Cross-agent counts are distinct read signatures shared by clients.</li>
          <li>Model and effort only include requests with usage records.</li>
          <li>Tool errors are separate from classified Codex shell exits. Only distinct Antigravity retry records contribute to retry usage. Tool failures do not imply another paid request. Session failures and Codex compactions cover whole matched sessions.</li>
          <li>Missing evidence contributes no observations.</li>
        </ul>
      </details>
    </div>
  );
}
function Breakdown({ title, rows }: { title: string; rows: Reduction[] }) {
  const [all, setAll] = React.useState(false);
  return (
    <Panel title={title}>
      <Table
        cols={["Group", "Eligible", "Gross", "Signed", "Excluded", "Largest output"]}
        rows={(all ? rows : rows.slice(0, 10)).map((r) => [
          r.label,
          r.eligible,
          r.gross,
          r.input - r.output,
          r.oversized,
          r.largestOutput,
        ])}
      />
      {rows.length > 10 && (
        <button className="button mt-2" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : "Show all " + rows.length}
        </button>
      )}
    </Panel>
  );
}
function RtkMissingHistory({ onRefresh }: { onRefresh?: (() => void) | undefined }) {
  const [copied, setCopied] = React.useState("");
  return (
    <section className="panel mt-4 rtk-missing" aria-labelledby="rtk-missing-title">
      <h2 id="rtk-missing-title">No RTK history yet</h2>
      <p className="text-sm">RTK wraps shell commands to shrink their output before an agent reads it. The CLI was detected, but it has not recorded a run.</p>
      <p className="text-sm">Run any supported command through RTK, then refresh:</p>
      <div className="rtk-command">
        <code>rtk git status</code>
        <button className="button compact-button" type="button" onClick={() => void navigator.clipboard?.writeText("rtk git status").then(() => setCopied("Copied"), () => setCopied("Copy failed"))}>Copy</button>
        <span role="status" className="text-xs">{copied}</span>
      </div>
      {onRefresh ? <button className="button active-button" type="button" onClick={onRefresh}>Refresh RTK history</button> : null}
    </section>
  );
}

export function Reductions({
  query,
  unavailable,
  onRepo,
  onRefresh,
}: {
  query: string;
  unavailable: React.ReactNode;
  onRepo: (repo: string) => void;
  onRefresh?: () => void;
}) {
  const { data, error } = useReport<ReductionReport | {status:"missing"|"not-detected"|"unreadable"}>("/api/rtk?" + query);
  if (error || data === undefined) return <Message error={error} />;
  if (!data) return <Message>RTK history is unavailable in this demo.</Message>;
  if ("status" in data) {
    if (data.status==="unreadable") return <Message>RTK history could not be read. Check file access and database compatibility.</Message>;
    if (data.status==="missing") return <RtkMissingHistory onRefresh={onRefresh} />;
    return <><Message>RTK history is missing and the CLI was not detected on the server path.</Message>{unavailable}</>;
  }
  const t = data.total;
  return (
    <div className="mt-4 grid gap-4">
      <p className="scope-note">Filtered RTK history · date and repository only. Agent attribution depends on available evidence.</p>
      <label className="text-sm">
        Filter all tables by repository{" "}
        <select className="button max-w-full" value="" onChange={(event) => onRepo(event.target.value)}>
          <option value="" disabled>
            {new URLSearchParams(query).has("repo")
              ? data.repos.map((r) => r.label).join(", ") || "No matches"
              : "All repositories"}
          </option>
          {data.repos.map((r, i) => (
            <option key={i} value={r.repoKey}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <Panel
        title="Initial command output"
        note="Only repository and date filters apply. RTK 1.3 excludes inputs above 7,500 estimated tokens. Gross ignores increases. Signed includes them. Largest output includes excluded rows. These estimates cannot establish provider savings."
      >
        <Stats
          rows={[
            ["Eligible commands", t.eligible],
            ["Gross reduction", t.gross],
            ["Signed reduction", t.input - t.output],
            ["Oversized excluded", t.oversized],
          ]}
        />
        <div className="reduction-bars">
          {[
            ["Before", t.input],
            ["After", t.output],
          ].map(([label, n]) => (
            <div key={label}>
              <span>{label}</span>
              <progress aria-label={String(label)} value={Number(n)} max={Math.max(t.input, t.output, 1)} />
              <strong>{compactNumber(Number(n))}</strong>
            </div>
          ))}
        </div>
        <p className="mt-3 text-sm">
          {t.input.toLocaleString()} input → {t.output.toLocaleString()} output ·{" "}
          {t.input ? ((100 * t.gross) / t.input).toFixed(1) + "% gross reduction" : "No eligible input"}
        </p>
      </Panel>
      <Panel
        title="Retrieved output"
        note={`Only unique eligible origins in the same directory and period are deducted. Recovery coverage is incomplete. Earliest retained command across all projects · ${data.earliest ? new Date(data.earliest).toLocaleDateString() : "unknown"}. Invalid records skipped across history · ${data.invalid}.`}
      >
        {data.retrieved === null ? (
          "No recall history available."
        ) : (
          <Stats
            rows={[
              ["Retrieved tokens", data.retrieved],
              ["Linked", data.linked],
              ["Unlinked", data.unlinked],
              ["Signed less linked", t.input - t.output - data.linked],
            ]}
          />
        )}
      </Panel>
      <Breakdown title="By repository" rows={data.repos} />
      <details className="panel more-charts">
        <summary>
          Agent attribution · {data.agents.find((r) => r.label === "Unattributed")?.eligible.toLocaleString() ?? 0} of{" "}
          {t.eligible.toLocaleString()} eligible commands unattributed
        </summary>
        <Breakdown title="By agent" rows={data.agents} />
        <p className="text-xs text-slate-500">
          Claude attribution requires a unique hook and command pair with identical directory and command within three seconds. It
          is inferred. Other activity stays unattributed.
        </p>
      </details>
      <Breakdown title="By command family" rows={data.families} />
    </div>
  );
}
