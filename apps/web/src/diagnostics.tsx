import { demoNow, apiFetch } from "./demo";
import React from "react";
import { ExternalLink } from "lucide-react";
import type { CapacityReport, CapacityWindow, EfficiencyResponse, Reduction, ReductionReport } from "@repospend/types";
import { compactNumber, money } from "./format";

function useReport<T>(url: string) {
  const [data, setData] = React.useState<T | null>();
  const [error, setError] = React.useState(false);
  React.useEffect(() => {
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
function Table({ cols, rows }: { cols: string[]; rows: (string | number)[][] }) {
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
      {!rows.length && <p className="p-2 text-sm">No matching observations.</p>}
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

function Balance({ w, now, failed }: { w: CapacityWindow; now: number; failed: boolean }) {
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
          Last reading {pct}% · {w.reset !== null && w.reset <= now ? "Reset passed" : failed ? "Refresh failed" : "Stale"}
        </small>
      )}
    </div>
  );
}
const providers = ["Codex", "Claude Code", "Antigravity"];
function primary(rows: CapacityWindow[], provider: string) {
  return rows.filter(
    (w) =>
      w.provider === provider &&
      (provider === "Antigravity"
        ? w.pool.toLowerCase() === "gemini models"
        : ["account", "all models"].includes(w.pool.toLowerCase())),
  );
}

export function CapacityStrip({ onOpen }: { onOpen: () => void }) {
  const { data, error } = useReport<CapacityReport>("/api/capacity");
  const clock = useClock();
  const now = demoNow ?? clock;
  if (data === null && !error) return null;
  return (
    <button type="button" className="panel capacity-strip" onClick={onOpen}>
      <span>
        <strong>Weekly capacity</strong>
        <small>{demoNow ? "Sample account" : "Account-wide"} · View all →</small>
      </span>
      {providers.map((provider) => {
        const w = primary(data?.windows ?? [], provider).find((w) => w.window === "Weekly");
        const known = w && current(w, now) && !data?.failed.includes(provider);
        return (
          <span key={provider}>
            <span>{provider === "Antigravity" ? "Antigravity · Gemini" : provider}</span>
            <strong>
              {known
                ? Number(w.remaining.toFixed(1)) + "% left"
                : error
                  ? "Unavailable"
                  : data === undefined
                    ? "Loading…"
                    : w
                      ? "Refresh"
                      : "Unknown"}
            </strong>
            {known && <progress aria-label={provider + " weekly remaining"} max={100} value={w.remaining} />}
          </span>
        );
      })}
    </button>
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
  const { data, error, setData } = useReport<CapacityReport>("/api/capacity");
  const clock = useClock(1000);
  const now = demoNow ?? clock;
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  async function refresh() {
    setBusy(true);
    setFailed(false);
    try {
      const res = await apiFetch("/api/capacity", { method: "POST", headers: { "X-RepoSpend-Refresh": "usage" } });
      if (!res.ok) throw Error();
      setData(await res.json());
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  if (error || !data)
    return <Message error={error}>{data === null ? "Capacity is unavailable in demo mode." : undefined}</Message>;
  const wait = Math.max(0, Math.ceil((data.refreshAvailableAt - now) / 1000));
  const active = data.windows
    .filter((w) => current(w, now) && !data.failed.includes(w.provider) && w.reset !== null)
    .sort((a, b) => a.reset! - b.reset!);
  const next = failed ? undefined : active[0];
  return (
    <div className="mt-4 grid gap-4">
      <section className="panel capacity-banner">
        <div>
          <small>{next ? "Next recorded reset" : "Account-wide quota"}</small>
          <h2>
            {next
              ? next.provider + " · " + next.pool + " · " + next.window + " in " + resetLabel(next.reset, now)
              : "Refresh for provider readings"}
          </h2>
        </div>
        {demoNow ? <strong>Simulated limits</strong> : <button className="button active-button" type="button" disabled={busy || wait > 0} onClick={refresh}>
          {busy ? "Checking…" : wait ? `Refresh available in ${wait}s` : "Refresh provider usage"}
        </button>}
      </section>
      <p className="scope-note">
        {demoNow ? "Sample account · Reset times are frozen at the end of the demo week. Filters never change account limits." : <>Subscription only · Account-wide, independent of dashboard filters. Refresh uses local Codex logs and signed-in Claude and
        Antigravity CLIs, which may contact their providers and update their own local state.</>}
      </p>
      {failed && <p role="alert">Refresh failed. Showing previous observations.</p>}
      <div className="panel quota-list">
        {providers.map((provider) => {
          const rows = primary(data.windows, provider);
          const other = data.windows.filter((w) => w.provider === provider && !rows.includes(w));
          const observed = rows[0]?.observed ?? other[0]?.observed;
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
                {!demoNow && provider === "Codex" && <UsageLink href="https://chatgpt.com/settings/usage?tab=overview" label="Codex usage" />}
                {!demoNow && provider === "Claude Code" && <UsageLink href="https://claude.ai/settings/usage" label="Claude usage" />}
                {!demoNow && provider === "Antigravity" && (
                  <UsageLink href="https://antigravity.google/docs/settings/" label="How to check quota" />
                )}
                {data.failed.includes(provider) && (
                  <p role="status" className="soon">
                    {provider === "Claude Code" && data.claudeFailure
                      ? claudeErrors[data.claudeFailure]
                      : "Refresh failed · check CLI sign-in or retry"}
                    {observed && " · earlier data only"}
                  </p>
                )}
              </div>
              {!rows.length?<div className="quota-empty"><strong>No account reading</strong>
                <small>{provider==="Codex"?"Open a recent Codex session and refresh":"Refresh provider usage to check limits"}</small></div>:["short", "weekly"].map((kind) => {
                const list = rows.filter((w) => (w.window === "Weekly") === (kind === "weekly"));
                return (
                  <div key={kind}>
                    {list.length ? (
                      list.map((w) => <Balance key={w.window} w={w} now={now} failed={failed || data.failed.includes(provider)} />)
                    ) : (
                      <div className="quota-empty">
                        <strong>{kind === "short" ? "Short window" : "Weekly"}</strong>
                        <small>{provider === "Codex" ? "No recent reading" : "No report · try refresh"}</small>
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
                      <Balance w={w} now={now} failed={failed || data.failed.includes(provider)} />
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
          After 30 minutes or a reset, the current balance becomes unknown. Codex shows the latest local observation, which may
          belong to a previous sign-in. Other providers reuse readings for 30 seconds. See Settings → Subscriptions for policy
          details.
        </p>
      </details>
    </div>
  );
}
export function Efficiency({ query, onOpenSession }: { query: string; onOpenSession: (id: string) => void }) {
  const { data, error } = useReport<EfficiencyResponse>("/api/efficiency?" + query);
  if (data === null) return <Message>Efficiency is unavailable in demo mode.</Message>;
  if (!data || error) return <Message error={error} />;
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
  return (
    <div className="mt-4 grid gap-4">
      <p className="scope-note" role="status">
        {e.tracked.toLocaleString()} requests with transcript evidence · {e.opaqueCalls.toLocaleString()} unresolved Codex
        wrappers. Counts are partial. Repetition can be intentional.
      </p>
      {!signals.some(item=>item.n>0) && <p className="panel p-4 text-sm">{e.tracked?"No large results, repeated actions, tool errors or cache gaps detected in available evidence.":"No transcript evidence available for these filters."}</p>}
      <div className="signal-grid empty:hidden">
        {signals.filter(item=>item.n>0).map((item) => {
          const examples = e.evidence
            .filter((row) => row[item.key] > 0)
            .sort((a, b) => b[item.key] - a[item.key])
            .slice(0, 5);
          return (
            <section className="panel signal" key={item.key}>
              <h2>{item.label}</h2>
              <strong>{item.n.toLocaleString()}</strong>
              {examples.length ? (
                <>
                  <p>{item.tip}</p>
                  <details>
                    <summary>Review sessions</summary>
                    {examples.map((row, i) => (
                      <button key={i} className="evidence-link" onClick={() => onOpenSession(row.id)}>
                        <span>
                          {row.repo} · {row.client} · {row.id.slice(-6)}
                        </span>
                        <b>{row[item.key]} →</b>
                      </button>
                    ))}
                  </details>
                </>
              ) : (
                <p>No matches in available records.</p>
              )}
            </section>
          );
        })}
      </div>
      <Panel
        title="Cache economics"
        note={`API-equivalent estimates for priced usage only. ${data.totals.unpricedRequests} unpriced units. Writes without a recorded duration cover ${c.unknownDurationWriteTokens.toLocaleString()} tokens. See Cost lab for rate assumptions.`}
      >
        {c.inputTokens>0 && <div className="input-mix">
          <div className="ratio-line" aria-hidden>
            <i style={{width:100*c.hitRate+"%",minWidth:0}}/>
            <i style={{width:100*(1-c.hitRate)+"%",minWidth:0}}/>
          </div>
          <p>Cache reads · {compactNumber(c.cachedInputTokens)} <span>Other input · {compactNumber(Math.max(0,c.inputTokens-c.cachedInputTokens))}</span></p>
          <small>Writes are reported separately and may overlap other input.</small>
        </div>}
        <Stats
          rows={[
            ["Read tokens", compactNumber(c.cachedInputTokens)],
            ["Write tokens", compactNumber(c.cacheWriteTokens)],
            ["Read share", c.inputTokens ? (c.hitRate * 100).toFixed(1) + "%" : "—"],
            ["Net value", data.totals.pricedRequests ? money(c.netSavingsUsd) : "—"],
          ]}
        />
      </Panel>
      <Panel
        title="Context pressure"
        note="A possible reuse gap means cached input fell from at least 1,024 tokens to zero while input held steady or grew. Comparisons use adjacent timed requests for the same model in a session within five minutes. Cache eligibility is unknown."
      >
        <Stats
          rows={[
            ["Possible reuse gaps", e.reuseDrops + " / " + e.comparisons],
            ["Largest input increase", e.comparisons ? compactNumber(e.maxGrowth) : "—"],
            ["Compactions", e.compactions],
            ["Tool results over 30k characters", e.largeResults],
          ]}
        />
      </Panel>
      <Panel
        title="Repeated work"
        note={`Fingerprints cover recognised Codex and Claude reads and shell commands. ${e.tracked.toLocaleString()} requests have transcript evidence. ${e.opaqueCalls.toLocaleString()} Codex wrapper calls could not be resolved. Tool events use the nearest following timed request, or the final one. Repeats use request times, with source order for ties and undated requests last. Cross-agent counts are distinct read signatures shared by clients. Session failures and Codex compactions cover whole matched sessions.`}
      >
        <Stats
          rows={[
            ["Read actions", e.readCount],
            ["Repeat reads", e.repeatedReads],
            ["Cross-agent reads", e.sharedReads],
            ["Other repeated commands", e.duplicateCommands],
          ]}
        />
        <Table
          cols={["Top repositories", "Repeats", "Large results", "Flagged commands"]}
          rows={e.hotspots.map((h) => [h.repo, h.repeats, h.large, h.failures])}
        />
      </Panel>
      <details className="panel more-charts" open={e.efforts.some(r=>r.effort!=="Unknown")}>
        <summary>Model and effort</summary>
      <Panel
        title="Recorded requests"
        note="Only requests with usage records are included. Unknown effort means it was not recorded."
      >
        <Table
          cols={["Model", "Effort", "Requests", "Tokens"]}
          rows={e.efforts.map((r) => [r.model, r.effort, r.requests, r.tokens])}
        />
      </Panel>
      </details>
      <Panel
        title="Failures and retries"
        note={`Tool errors above are separate from classified Codex shell exits. Only distinct Antigravity retry records contribute to retry usage. ${e.unpricedRetries} unpriced. Tool failures do not imply another paid request. Missing evidence contributes no observations.`}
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
          Known API-equivalent retry cost · {e.retries > e.unpricedRetries ? money(e.retryCost) : "Unavailable"}
        </p>
      </Panel>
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
export function Reductions({
  query,
  unavailable,
  onRepo,
}: {
  query: string;
  unavailable: React.ReactNode;
  onRepo: (repo: string) => void;
}) {
  const { data, error } = useReport<ReductionReport | {status:"missing"|"not-detected"|"unreadable"}>("/api/rtk?" + query);
  if (error || data === undefined) return <Message error={error} />;
  if (!data) return <Message>RTK history is unavailable in this demo.</Message>;
  if ("status" in data) {
    if (data.status==="unreadable") return <Message>RTK history could not be read. Check file access and database compatibility.</Message>;
    if (data.status==="missing") return <Message>RTK history is missing. The CLI was detected. Run a supported command through RTK, then refresh.</Message>;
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
