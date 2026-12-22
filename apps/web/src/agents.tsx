import { apiFetch } from "./demo";
import React from "react";
import type { ApiData, Filters, Session, Summary, ViewKey } from "./app-types";
import { compactNumber, formatDateTime, hasCostGap, money } from "./format";
import { sourceLabel } from "./ui-utils";
import { sessionCostTotal, sessionDisplayTitle } from "./selectors";

export const hues: Record<Session["sourceClient"], string> = {
  codex: "#5eead4",
  claude: "#fbb07b",
  antigravity: "#91acff",
  "gemini-cli": "#c4b5fd",
  copilot: "#f9a8d4",
  cursor: "#93c5fd",
  opencode: "#bef264",
  unknown: "#94a3b8",
};
const percent = (a: number, b: number) =>
  b > 0 ? ((100 * a) / b).toFixed(1) + "%" : "—";

export function agentRows(sessions: Session[]) {
  return [...new Set(sessions.map((s) => s.sourceClient))]
    .map((client) => {
      const list = sessions
        .filter((s) => s.sourceClient === client)
        .sort((a, b) => b.totalTokens - a.totalTokens);
      const sum = (pick: (s: Session) => number) =>
        list.reduce((n, s) => n + pick(s), 0);
      const total = sessionCostTotal(list);
      // Percentiles need complete session costs; a known subtotal would pull them down.
      const priced = list.filter((s) => s.estimatedCostUsd !== undefined && !s.unpricedTokens);
      const costs = priced
        .map((s) => s.estimatedCostUsd!)
        .sort((a, b) => a - b);
      const mid = Math.floor(costs.length / 2);
      const input = sum((s) => s.inputTokens),
        cached = sum((s) => s.cachedInputTokens);
      const repos = new Map<
        string,
        { id: string; label: string; tokens: number }
      >();
      for (const s of list) {
        const repo = repos.get(s.repoRoot) ?? {
          id: s.repoRoot,
          label: s.repoName,
          tokens: 0,
        };
        repo.tokens += s.totalTokens;
        repos.set(repo.id, repo);
      }
      return {
        client,
        list,
        input,
        cached,
        total: sum((s) => s.totalTokens),
        writes: sum((s) => s.cacheCreationInputTokens ?? 0),
        output: sum((s) => s.outputTokens),
        reasoning: sum((s) => s.reasoningTokens),
        cache: percent(cached, input),
        priced: priced.length,
        cost: total.estimatedCostUsd,
        gap: hasCostGap(total),
        median: costs.length
          ? (costs[mid]! + costs[Math.floor((costs.length - 1) / 2)]!) / 2
          : undefined,
        p90: costs[Math.ceil(costs.length * 0.9) - 1],
        repos: [...repos.values()].sort((a, b) => b.tokens - a.tokens),
      };
    })
    .sort((a, b) => b.total - a.total);
}

type Client = Session["sourceClient"];
type Actions = {
  onAgent: (client: Client, view: ViewKey) => void;
  onSession: (id: string) => void;
  onRepo: (repo: string, client: Client) => void;
};

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const max = values.reduce((v, n) => Math.max(v, n), 1);
  const points = values
    .map((v, i) =>
      [(i * 96) / (values.length - 1), 25 - (23 * v) / max].join(","),
    )
    .join(" ");
  return (
    <svg viewBox="0 0 96 28" className="agent-spark" aria-hidden="true">
      <polyline
        points={points}
        stroke="currentColor"
        fill="none"
        strokeWidth={2}
      />
    </svg>
  );
}

export function AgentPanel({
  data,
  compact = false,
  onAgent,
  onSession,
  onRepo,
  onAll,
}: { data: ApiData; compact?: boolean; onAll: () => void } & Actions) {
  const rows = React.useMemo(() => agentRows(data.sessions), [data.sessions]);
  const detail=React.useRef<HTMLElement>(null);
  const [selected, setSelected] = React.useState<Client>();
  const [expanded, setExpanded] = React.useState(false);
  const [metric,setMetric] = React.useState("Tokens");
  const measure = (r:typeof rows[number])=>metric==="Sessions"?r.list.length:metric==="API equivalent"?r.cost:r.total;
  const total = rows.reduce((n,r)=>n+(measure(r)??0),0);
  const ordered = [...rows].sort((a,b)=>(measure(b)??-1)-(measure(a)??-1));
  const row = rows.find((r) => r.client === selected) ?? rows[0];
  if (!row)
    return (
      <p className="scope-note">
        No matching sessions. Widen the range or clear filters.
      </p>
    );
  const series = data.agentActivity?.find((r) => r.client === row.client);
  const effortKnown = series?.efforts.some((e) => e.effort !== "Unknown") ?? false;
  const axis = (series?.interval === "hour" ? data.hours : data.days)
    .map((g) => g.id)
    .filter((k) => !k.startsWith("unknown"))
    .sort();
  return (
    <div className="agents">
      <section className="panel agent-panel">
        <div className="agent-head">
          <h2>Usage by agent</h2>
          {compact ? (
            <button className="text-button" onClick={onAll}>
              Compare agents →
            </button>
          ) : (
            <div className="breakdown-tabs" role="group" aria-label="Agent ranking">
              {["Tokens","Sessions","API equivalent"].map(name=>
                <button key={name} className={metric===name?"active":""} aria-pressed={metric===name} onClick={()=>setMetric(name)}>{name}</button>)}
            </div>
          )}
        </div>
        <div className="agent-line agent-labels" aria-hidden="true">
          <span>Agent · daily tokens</span>
          <span>{metric} · share</span>
          <span>{metric==="Sessions"?"Tokens":"Sessions"}</span>
          <span>Cache reads</span>
          <span>{metric==="API equivalent"?"Tokens":"API equivalent"}</span>
        </div>
        {(compact && !expanded ? ordered.slice(0, 3) : ordered).map((r) => {
          const buckets = new Map(
            data.agentActivity
              ?.find((a) => a.client === r.client)
              ?.buckets.map((b) => [b.id, b.totalTokens]),
          );
          return (
            <button
              key={r.client}
              className="agent-line"
              style={{ "--agent": hues[r.client] } as React.CSSProperties}
              aria-pressed={compact ? undefined : r.client === row.client}
              onClick={() => {
                if(compact) return onAgent(r.client,"agents");
                setSelected(r.client);
                if(window.matchMedia("(max-width: 700px)").matches){
                  detail.current?.scrollIntoView({block:"start"});
                }
              }}
            >
              <span className="agent-name">
                <i />
                {sourceLabel(r.client)}
                <Spark values={axis.map((id) => buckets.get(id) ?? 0)} />
              </span>
              <span>
                <small>{metric}</small>
                {metric==="API equivalent"?money(r.cost):compactNumber(measure(r)??0)}{" "}
                <em>{measure(r)===undefined||!total?"—":percent(measure(r)!,total)}</em>
                {metric==="API equivalent" && r.cost !== undefined && r.gap && <em> partial</em>}
                <span className="share-track">
                  <span
                    style={{
                      width: measure(r)===undefined||!total?"0%":percent(measure(r)!,total),
                    }}
                  />
                </span>
              </span>
              <span>
                <small>{metric==="Sessions"?"Tokens":"Sessions"}</small>
                {metric==="Sessions"?compactNumber(r.total):r.list.length.toLocaleString()}
              </span>
              <span>
                <small>Cache reads</small>
                {r.cache}
              </span>
              <span>
                <small>{metric==="API equivalent"?"Tokens":"API equivalent"}</small>
                {metric==="API equivalent"?compactNumber(r.total):money(r.cost)}
                {metric!=="API equivalent" && r.cost !== undefined && r.gap && <em> partial</em>}
              </span>
            </button>
          );
        })}
        {compact && rows.length > 3 && (
          <button
            className="text-button py-2"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded
              ? "Show top three"
              : "Show " + (rows.length - 3) + " more agents"}
          </button>
        )}
        {!compact && (
          <p className="agent-note">
            Lines show tokens across active{" "}
            {series?.interval === "hour" ? "hours" : "days"} in this view. Cache
            reads are a share of input. API equivalents use known estimates
            only.
          </p>
        )}
      </section>
      {!compact && (
        <section ref={detail} className="panel agent-panel" style={{scrollMarginTop:72}}>
          <div className="agent-head">
            <h2>
              {sourceLabel(row.client)} · {row.repos.length}{" "}
              {row.repos.length === 1 ? "repo / folder" : "repos / folders"}
            </h2>
            <div className="flex flex-wrap gap-3">
              {(["sessions", "models", "efficiency"] as const).map((v) => (
                <button
                  key={v}
                  className="text-button capitalize"
                  onClick={() => onAgent(row.client, v)}
                >
                  {v} →
                </button>
              ))}
            </div>
          </div>
          <dl className="agent-stats">
            {Object.entries({
              "Tokens / session": compactNumber(row.total/row.list.length),
              "Input excluding reads": compactNumber(
                Math.max(0, row.input - row.cached),
              ),
              "Cache writes reported": row.writes
                ? compactNumber(row.writes)
                : "—",
              Output: compactNumber(row.output),
              Reasoning: compactNumber(row.reasoning),
              "Median estimate": money(row.median),
              "90th percentile": money(row.p90),
              "Fully priced sessions": row.priced + " / " + row.list.length,
              "Top session share": percent(row.list[0]!.totalTokens, row.total),
            }).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <div className="agent-lists">
            <div>
              <h3>Top repositories and folders</h3>
              {row.repos.slice(0, 5).map((r) => (
                <button
                  key={r.id}
                  title={r.id}
                  onClick={() => onRepo(r.id, row.client)}
                >
                  <span>{r.label}</span>
                  <b>{compactNumber(r.tokens)}</b>
                </button>
              ))}
            </div>
            <div>
              <h3>Largest sessions</h3>
              {row.list.slice(0, 5).map((s) => (
                <button type="button" key={s.id} title={sessionDisplayTitle(s)} onClick={() => onSession(s.id)}>
                  <span className="agent-session">
                    <span>{sessionDisplayTitle(s)}</span>
                    <small>{s.repoName} · {formatDateTime(s.startedAt)}</small>
                  </span>
                  <b>{compactNumber(s.totalTokens)}</b>
                </button>
              ))}
            </div>
          </div>
          <div className={`agent-effort ${effortKnown ? "" : "agent-effort-no-effort"}`}>
            <h3>{effortKnown ? "Model and effort" : "Models"} · recorded requests</h3>
            {series?.efforts.length ? <div className="agent-effort-head" aria-hidden="true"><span>Model</span>{effortKnown ? <span>Effort</span> : null}<span>Requests</span><b>Tokens</b></div> : null}
            {series?.efforts.length ? (
              series.efforts.map((e) => (
                <div key={JSON.stringify([e.model, e.effort])}>
                  <span>{e.model}</span>
                  {effortKnown ? <span><small className="agent-effort-label">Effort · </small>{e.effort}</span> : null}
                  <span>{e.requests.toLocaleString()} {e.requests === 1 ? "request" : "requests"}</span>
                  <b>{compactNumber(e.tokens)} tokens</b>
                </div>
              ))
            ) : (
              <p>No request breakdown available.</p>
            )}
          </div>
          <p className="agent-note">
            Top repositories and largest sessions are ranked by tokens. Estimates describe priced sessions. Cache
            writes are included in input where reported. {effortKnown ? "Unknown effort means the source omitted it." : "Effort is hidden because this agent did not record it."}
          </p>
        </section>
      )}
    </div>
  );
}

export function previousWindow(from: string, to: string, now: number) {
  if (!from || !to) return;
  const start = Date.parse(from.includes("T") ? from : from + "T00:00:00.000Z");
  const end = Math.min(
    now,
    Date.parse(to.includes("T") ? to : to + "T23:59:59.999Z"),
  );
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return;
  const previousStart = new Date(start - (end - start + 1));
  if (!Number.isFinite(previousStart.getTime())) return;
  return {
    from: previousStart.toISOString(),
    to: new Date(start - 1).toISOString(),
  };
}

function comparisonDate(value: string) {
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
}

export function ComparePeriod({
  filters,
  query,
  data,
}: {
  filters: Filters;
  query: string;
  data: ApiData;
}) {
  const [prior, setPrior] = React.useState<Summary>();
  const [status, setStatus] = React.useState("");
  const range = React.useMemo(
    () =>
      previousWindow(
        filters.from,
        filters.to,
        Date.parse(data.scan.lastScannedAt),
      ),
    [filters, data],
  );
  if (!range) return null;
  async function compare() {
    if (!range) return;
    setStatus("Loading…");
    const params = new URLSearchParams(query);
    params.set("from", range.from);
    params.set("to", range.to);
    params.set("summaryOnly", "1");
    try {
      const res = await apiFetch("/api/dashboard?" + params);
      if (!res.ok) throw Error();
      const old = (await res.json()) as Summary;
      setPrior(old);
      setStatus(old.sessionCount ? "" : "No earlier records");
    } catch {
      setStatus("Retry comparison");
    }
  }
  const diff = (a: number, b: number) =>
    b > 0
      ? (((a - b) / b) * 100).toLocaleString(undefined, {
          maximumFractionDigits: 1,
          signDisplay: "always",
        }) + "%"
      : "—";
  const s = data.summary;
  return (
    <div className="period-line" role="status">
      {!prior?.sessionCount ? (
        <button
          className="text-button"
          disabled={status === "Loading…"}
          onClick={compare}
        >
          {status || "Compare with previous period"}
        </button>
      ) : (
        <>
          <strong>vs previous period</strong>
          <span>Tokens {diff(s.totalTokens, prior.totalTokens)}</span>
          <span>Sessions {diff(s.sessionCount, prior.sessionCount)}</span>
          <span>
            Cache reads{" "}
            {s.inputTokens && prior.inputTokens
              ? ((s.cachedInputPct - prior.cachedInputPct) * 100).toFixed(1) +
                " pp"
              : "—"}
          </span>
          <span>
            API equivalent{" "}
            {hasCostGap(s) || hasCostGap(prior)
              ? "partial"
              : diff(s.estimatedCostUsd ?? 0, prior.estimatedCostUsd ?? 0)}
          </span>
        </>
      )}
      <small>
        {comparisonDate(range.from)} –{" "}
        {comparisonDate(range.to)}
      </small>
    </div>
  );
}
