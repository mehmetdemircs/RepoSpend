import { apiFetch, demoNow, publicDemo } from "./demo";
import { ModelPicker } from "./model-picker";
import React from "react";
import { FlaskConical, GitCommitHorizontal, History, RefreshCw, Sparkles, TriangleAlert } from "lucide-react";
import type { CacheInsightRow, CostAnalysisResponse, PricingCoverageStatus, WeeklyDriverRow } from "@repospend/types";
import { compactNumber, count, formatDateTime, money, percent, tokens } from "./format";
import { ValueIndex } from "./value-index";
import { cacheShare, weekReport, weeklyAdvice, weeklyAdviceIsWarning } from "./week-report";
import type { AgentActivity } from "@repospend/types";
import { downloadText, sourceLabel } from "./ui-utils";
import { sessionShortId, truncateText } from "./selectors";
import type { Session } from "./app-types";

type PricingMode = CostAnalysisResponse["pricingMode"];
type DriverDimension = "byModel" | "byRepo" | "bySource";
type CacheDimension = "byModel" | "bySource" | "byRepo";

const coverageLabels: Record<PricingCoverageStatus, { label: string; tone: string; detail: string }> = {
  exact: { label: "Exact", tone: "good", detail: "Bundled rate card for this exact model id." },
  inherited: { label: "Inherited", tone: "info", detail: "Priced with a related version or family card." },
  override: { label: "Custom override", tone: "neutral", detail: "Priced with a rate you changed or added in Settings." },
  partial: { label: "Partial", tone: "warning", detail: "Priced with an assumption, such as short-context rates when the request size is missing." },
  unknown: { label: "Unknown", tone: "critical", detail: "No usable rate card, so these requests stay unpriced." },
  free: { label: "Free", tone: "good", detail: "OpenCode lists this exact model as free on its own provider, so these requests cost $0. Other providers keep their own rates." },
};

/**
 * Local recalculation over the requests RepoSpend already scanned. Nothing here changes the dashboard's
 * stored estimates or pricing settings; switching modes only reprices in memory on the local server.
 */
export function CostLabPage({ query, refreshKey, onOpenSession, activity, initialSection }: { activity: AgentActivity[]; initialSection: string; query: string; refreshKey: number; onOpenSession: (sessionId: string) => void }) {
  const [pricingMode, setPricingMode] = React.useState<PricingMode>("current");
  const [targets, setTargets] = React.useState<string[]>(publicDemo ? ["gpt-6.3-astra", "claude-opus-5-5", "gemini-4-neon"] : []);
  const [section, setSection] = React.useState(initialSection);
  const whatIfTarget = targets[0];
  const comparisonKey = JSON.stringify(targets.slice(1));
  const [whatIfFrom, setWhatIfFrom] = React.useState("");
  const [analysis, setAnalysis] = React.useState<CostAnalysisResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  // Preselect one target once so the simulator opens with a result; a user who clears it keeps it empty.
  const autoPicked = React.useRef(targets.length > 0);

  React.useEffect(() => {
    const params = new URLSearchParams(query);
    if (pricingMode === "historical") params.set("pricing", "historical");
    if (whatIfTarget) params.set("whatIf", whatIfTarget);
    for (const target of JSON.parse(comparisonKey) as string[]) params.append("compare",target);
    if (whatIfTarget && whatIfFrom) params.set("whatIfFrom", whatIfFrom);
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    apiFetch(`/api/analysis?${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
        const next = await response.json() as CostAnalysisResponse;
        if(controller.signal.aborted)return;
        setAnalysis(next);
        // A filter change can remove the replayed model or target; drop the stale choice instead of showing zero comparisons.
        if (whatIfFrom && !next.coverage.rows.some((row) => row.model === whatIfFrom)) setWhatIfFrom("");
        if (!controller.signal.aborted) setTargets(old => old.filter(t=>next.whatIfModels.includes(t)));
        if (!autoPicked.current && next.totals.pricedRequests > 0) {
          autoPicked.current = true;
          const used = new Set(next.coverage.rows.map((row) => row.model));
          const pick = next.whatIfModels.find((model) => !used.has(model)) ?? next.whatIfModels[0];
          if (pick) setTargets(old => old.length ? old : [pick]);
        }
      })
      .catch((fetchError: unknown) => {
        if (!controller.signal.aborted) setError(fetchError instanceof Error ? fetchError.message : String(fetchError));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, pricingMode, whatIfTarget, comparisonKey, whatIfFrom, refreshKey]);

  if (error && !analysis) {
    return (
      <div className="panel error-state mt-4" role="alert">
        <TriangleAlert className="mt-0.5 h-5 w-5" aria-hidden />
        <div>
          <strong>Unable to run the local cost analysis.</strong>
          <p>{error}</p>
        </div>
      </div>
    );
  }
  if (!analysis) return <div className="panel mt-4 p-4 text-sm text-slate-400" aria-live="polite">Repricing local usage…</div>;

  // Labels follow the result actually shown, not the toggle, so a failed refresh never relabels old numbers.
  const modeLabel = analysis.pricingMode === "historical" ? "rates in effect on each request's date" : "current rates";
  return (
    <section className={`cost-lab mt-4 space-y-4 ${loading ? "cost-lab-loading" : ""}`} aria-busy={loading}>
      <div className="panel cost-lab-header">
        <div className="panel-heading">
          <div>
            <h2>Pricing scope</h2>
            <p className="text-sm text-slate-400">Reprices your recorded requests locally to explain API-equivalent cost. Estimates only, not your bill.</p>
            <p className="text-xs text-slate-500">The rate toggle applies to Cost lab only; the rest of the dashboard always uses current rates. Historical rates compares both.</p>
          </div>
          <div className="panel-actions">
            {loading ? <span className="cost-lab-status"><RefreshCw className="h-3.5 w-3.5" aria-hidden />Updating</span> : null}
            <div className="breakdown-tabs" role="group" aria-label="Pricing used for this view">
              <button type="button" className={pricingMode === "current" ? "active" : ""} aria-pressed={pricingMode === "current"} onClick={() => setPricingMode("current")}>Current rates</button>
              <button type="button" className={pricingMode === "historical" ? "active" : ""} aria-pressed={pricingMode === "historical"} onClick={() => setPricingMode("historical")}>Rates on request date</button>
            </div>
          </div>
        </div>
        <div className="page-summary-panel p-4">
          <Stat label={`Known cost at ${modeLabel}`} value={money(analysis.totals.pricedRequests ? analysis.totals.knownCostUsd : undefined)} detail={`${count(analysis.totals.pricedRequests, "priced request")} · ${count(analysis.totals.sessionCount, "session")}`} />
          <Stat label="Unpriced requests" value={compactNumber(analysis.totals.unpricedRequests)} detail={analysis.totals.unpricedRequests ? "Left out of every total below instead of guessed" : analysis.totals.pricedRequests ? "All recorded usage units have rates" : "No token usage to price"} />
          <Stat label="Request-level detail" value={percent(shareOf(analysis.granularity.request.totalTokens, analysis.totals.totalTokens))} detail={granularityDetail(analysis)} />
          <Stat label="Priced tokens" value={percent(analysis.coverage.pricedTokenShare)} detail={`${tokens(analysis.totals.totalTokens)} in this view`} />
        </div>
        {error ? (
          <p className="cost-lab-note mx-4 mb-4" role="alert"><TriangleAlert className="h-4 w-4" aria-hidden />Couldn't refresh the analysis ({error}). Showing the last successful result, priced at {modeLabel}.</p>
        ) : null}
        {reconciliationNote(analysis)}
      </div>

      <div className="breakdown-tabs lab-tabs" role="group" aria-label="Cost lab reports">
        {["Simulator","Value Index","Weekly changes","Cache","Cost per session & commit","Historical rates"].map(name=>
          <button key={name} className={section===name?"active":""} aria-pressed={section===name} onClick={()=>setSection(name)}>{name}</button>)}
      </div>
      {section==="Weekly changes" ? <WeeklyPanel weekly={analysis.weekly} mode={analysis.pricingMode} pending={loading || !!error}/> :
       section==="Value Index" ? <ValueIndex activity={activity} cards={loading || error || !analysis.totals.totalTokens ? [] : analysis.whatIfModels}
         replay={card=>{ setTargets([card]); setSection("Simulator"); }} /> :
       analysis.totals.totalTokens === 0 ? (
        <div className="panel empty-panel">
          <div className="font-semibold">No token-bearing usage in this filtered view</div>
          <p className="mt-1 text-sm text-slate-400">Widen the date range or clear filters. Sessions without token data can't be repriced, so they never get an invented cost.</p>
        </div>
      ) : (
        <>
          {section==="Simulator" && <WhatIfPanel analysis={analysis} targets={targets} setTargets={setTargets} from={whatIfFrom} setFrom={setWhatIfFrom} pending={loading||!!error}/>}
          {section==="Cache" && <CachePanel cache={analysis.cache} />}
          {section==="Cost per session & commit" && <div className="cost-lab-grid">
            <TaskPanel tasks={analysis.tasks} onOpenSession={onOpenSession} />
            <CommitPanel commits={analysis.commits} />
          </div>}
          {section==="Historical rates" && <div className="cost-lab-grid">
            <HistoricalPanel analysis={analysis} />
            <CoveragePanel coverage={analysis.coverage} />
          </div>}
        </>
      )}
    </section>
  );
}

function WhatIfPanel({ analysis, targets, setTargets, from, setFrom, pending }: {
  analysis: CostAnalysisResponse; targets: string[]; setTargets: (values: string[]) => void;
  from: string; setFrom: (value: string) => void; pending:boolean;
}) {
  const result = pending || analysis.whatIf?.targetModel !== targets[0] ? undefined : analysis.whatIf;
  const simulations = result ? [result, ...(analysis.comparisons ?? [])] : [];
  const maximum = Math.max(0,...simulations.flatMap(r=>[r.actualCostUsd,r.simulatedCostUsd]));
  const usedModels = analysis.coverage.rows.map((row) => row.model).filter((model, index, all) => all.indexOf(model) === index);
  const delta = result ? result.simulatedCostUsd - result.actualCostUsd : 0;
  return (
    <div className="panel">
      <div className="panel-heading">
        <div>
          <h2 className="cost-lab-title"><FlaskConical className="h-4 w-4" aria-hidden />What-if model simulator</h2>
          <p className="text-sm text-slate-400">Replays {demoNow ? "sample requests" : "your real requests"} on another rate card, keeping token counts, cache reads and writes, and request size.</p>
        </div>
      </div>
      <div className="cost-lab-controls p-4">
        <ModelPicker label="Replay usage from" value={from} change={setFrom} options={usedModels} observed={usedModels} placeholder="All observed models"/>
        {Array.from({length:Math.min(3,targets.length+1)},(_,i)=>
          <ModelPicker key={i} label={i===0?"As if it ran on":"Compare model "+(i+1)} value={targets[i]??""}
            options={analysis.whatIfModels.filter(x=>x===targets[i]||!targets.includes(x))}
            observed={usedModels} placeholder={i===0?"Choose a model…":"Add another model…"}
            change={value=>{const next=targets.slice();next[i]=value;setTargets(next.filter(Boolean))}}/>)}
      </div>
      {!result ? (
        <p className="px-4 pb-4 text-sm text-slate-400">{pending?"Comparison unavailable while results are out of date.":"Choose up to three rate cards. This simulation uses no provider credits."}</p>
      ) : (
        <div className="px-4 pb-4">
          <h3 className="font-semibold">API-equivalent estimates</h3>
          <div className="sim-key"><span>Recorded</span><span>Simulated</span></div>
          {simulations.map(r=>{
            const diff = r.simulatedCostUsd-r.actualCostUsd;
            return <div className="sim-row" key={r.targetModel}>
              <strong>{r.targetModel}</strong>
              {r.comparableRequests ? <>
                <span>{money(r.simulatedCostUsd)} · {signedMoney(diff)} {r.actualCostUsd>0 && "("+percent(Math.abs(diff)/r.actualCostUsd)+(diff<0?" lower":diff>0?" higher":" change")+")"}</span>
                <div className="sim-bars" aria-hidden><i style={{width:(maximum?100*r.actualCostUsd/maximum:0)+"%"}}/><i style={{width:(maximum?100*r.simulatedCostUsd/maximum:0)+"%"}}/></div>
                <small>Recorded estimate {money(r.actualCostUsd)} · {count(r.comparableRequests,"comparable request")} · {r.excludedRequests} excluded</small>
              </>:<span>No comparable priced requests · {r.excludedRequests} excluded</span>}
            </div>
          })}
          {simulations.some(r=>r.excludedRequests>0)&&<p className="scope-note">Missing prices can change the request set for each target. Compare each estimate with its own recorded baseline.</p>}
          {result.comparableRequests>0 && <details className="mt-4"><summary className="cursor-pointer">Breakdown for {result.targetModel}</summary>
          <div className="page-summary-panel">
            <Stat label="Recorded API-equivalent estimate" value={money(result.actualCostUsd)} detail={count(result.comparableRequests, "comparable request")} />
            <Stat label={`On ${result.targetModel}`} value={money(result.simulatedCostUsd)} />
            <Stat label="Difference" value={<span className={deltaClass(delta)}>{signedMoney(delta)}</span>} detail={result.actualCostUsd ? `${delta >= 0 ? "+" : "−"}${percent(Math.abs(delta) / result.actualCostUsd)}` : undefined} />
            <Stat label="Left out" value={compactNumber(result.excludedRequests)} detail="Requests missing a rate card on either side" />
          </div>
          <div className="table-wrap mt-3">
            <table className="cost-lab-table">
              <thead>
                <tr><th>Recorded model</th><th className="numeric">Requests</th><th className="numeric">Tokens</th><th className="numeric">Recorded estimate</th><th className="numeric">Simulated</th><th className="numeric">Change</th></tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr key={row.model}>
                    <td className="font-medium">{row.model}</td>
                    <td className="numeric">{compactNumber(row.requests)}{row.excludedRequests ? <span className="cost-lab-muted"> ({row.excludedRequests} left out)</span> : null}</td>
                    <td className="numeric">{compactNumber(row.totalTokens)}</td>
                    <td className="numeric">{money(row.actualCostUsd)}</td>
                    <td className="numeric">{money(row.simulatedCostUsd)}</td>
                    <td className={`numeric ${deltaClass(row.simulatedCostUsd - row.actualCostUsd)}`}>{signedMoney(row.simulatedCostUsd - row.actualCostUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </details>}
          <p className="mt-2 text-xs text-slate-400">Assumes identical token usage. A different model tokenizes and behaves differently, so treat this as a rate comparison, not a forecast.</p>
        </div>
      )}
    </div>
  );
}

function WeeklyPanel({ weekly, mode, pending }: { weekly: CostAnalysisResponse["weekly"]; mode: PricingMode; pending: boolean }) {
  const report = weekReport(weekly, mode, !!demoNow);
  const [copied, setCopied] = React.useState("");
  const comparable = weekly.previous.pricedRequests && weekly.current.pricedRequests;
  const [dimension, setDimension] = React.useState<DriverDimension>("byModel");
  const rows = weekly[dimension];
  const maxDelta = Math.max(...rows.map((row) => Math.abs(row.deltaUsd)), 0);
  const empty = !weekly.current.sessionCount && !weekly.previous.sessionCount;
  return (
    <div className="panel">
      <div className="panel-heading">
        <div>
          <h2>Weekly change drivers</h2>
          <p className="text-sm text-slate-400">{shortDate(new Date(Date.parse(weekly.currentWeek.from) + 1).toISOString())}–{shortDate(weekly.currentWeek.to)} vs the 7 days before · Fixed 14-day window ending at the selected end date</p>
        </div>
        <Tabs value={dimension} onChange={setDimension} label="Change driver dimension" options={[["byModel", "Model"], ["byRepo", "Repo"], ["bySource", "Source"]]} />
      </div>
      {empty ? <p className="p-4 text-sm text-slate-400">No dated usage in the last two weeks of this view.</p> : (
        <div className="p-4">
          <div className="page-summary-panel">
            <Stat label="Previous 7 days" value={money(weekly.previous.pricedRequests ? weekly.previous.knownCostUsd : undefined)} detail={tokens(weekly.previous.totalTokens) + " · " + cacheShare(weekly.previous) + " cache share"} />
            <Stat label="Last 7 days" value={money(weekly.current.pricedRequests ? weekly.current.knownCostUsd : undefined)} detail={tokens(weekly.current.totalTokens) + " · " + cacheShare(weekly.current) + " cache share"} />
            <Stat label="Known cost change" value={!comparable ? "—" : <span className={deltaClass(weekly.deltaUsd)}>{signedMoney(weekly.deltaUsd)}</span>} detail={comparable && weekly.previous.knownCostUsd ? `${weekly.deltaUsd >= 0 ? "+" : "−"}${percent(Math.abs(weekly.deltaUsd) / weekly.previous.knownCostUsd)}` : "No comparable baseline"} />
          </div>
          <p className="mt-3 text-sm">Sessions with missing token usage · previous {weekly.previous.missingUsageSessions} of {weekly.previous.sessionCount} · latest {weekly.current.missingUsageSessions} of {weekly.current.sessionCount}</p>
          <p className={"review-lead" + (weeklyAdviceIsWarning(weekly) ? " is-warning" : "")}>{weeklyAdvice(weekly)}</p>
          <details className="week-preview">
            <summary>Preview weekly report</summary>
            <p>Only totals and anonymous groups appear below. Check the numbers and dates before sharing.</p>
            <pre>{report}</pre>
            <div className="flex flex-wrap items-center gap-2">
              <button className="button" disabled={pending} onClick={()=>downloadText("repospend-week-" + weekly.currentWeek.to.slice(0,10) + ".md", report)}>Download Markdown</button>
              <button className="button" disabled={pending} onClick={()=>{
                void navigator.clipboard?.writeText(report).then(()=>setCopied("Copied"),()=>setCopied("Copy failed · use Download"));
              }}>Copy Markdown</button>
              {copied && <span role="status" className="text-sm text-slate-400">{copied}</span>}
            </div>
          </details>
          {rows.length > 0 && <p className="mt-3 text-sm text-slate-400">Largest changes in known cost · previous → latest · unpriced amounts contribute zero</p>}
          <ul className="driver-list mt-3">
            {rows.map((row) => <DriverRow key={row.id} row={row} dimension={dimension} maxDelta={maxDelta} />)}
          </ul>
          {weekly.current.unpricedRequests + weekly.previous.unpricedRequests > 0 ? (
            <p className="mt-2 text-xs text-slate-400">{count(weekly.current.unpricedRequests + weekly.previous.unpricedRequests, "unpriced request")} are counted in tokens but not in cost.</p>
          ) : null}
        </div>
      )}
    </div>
  );
}

function DriverRow({ row, dimension, maxDelta }: { row: WeeklyDriverRow; dimension: DriverDimension; maxDelta: number }) {
  const label = dimension === "bySource" ? sourceLabel(row.id as Session["sourceClient"]) : row.label;
  const width = maxDelta ? Math.max(2, (Math.abs(row.deltaUsd) / maxDelta) * 100) : 0;
  return (
    <li className="driver-row">
      <div className="driver-label" title={label}>{label}</div>
      <div className="driver-bar" aria-hidden><div className={row.deltaUsd >= 0 ? "driver-up" : "driver-down"} style={{ width: `${width}%` }} /></div>
      <div className={`driver-value ${deltaClass(row.deltaUsd)}`}>{signedMoney(row.deltaUsd)}</div>
      <div className="driver-detail">{money(row.previousCostUsd)} → {money(row.currentCostUsd)}</div>
    </li>
  );
}

function CachePanel({ cache }: { cache: CostAnalysisResponse["cache"] }) {
  const [dimension, setDimension] = React.useState<CacheDimension>("byModel");
  const totals = cache.totals;
  return (
    <div className="panel">
      <div className="panel-heading">
        <div>
          <h2>Cache insights</h2>
          <p className="text-sm text-slate-400">How cache reads and writes change estimated API-equivalent cost versus plain input rates. Not savings on your bill.</p>
        </div>
        <Tabs value={dimension} onChange={setDimension} label="Cache breakdown" options={[["byModel", "Model"], ["bySource", "Source"], ["byRepo", "Repo"]]} />
      </div>
      <div className="p-4">
        <div className="page-summary-panel">
          <Stat label="Cache hit rate" value={percent(totals.hitRate)} detail={`${tokens(totals.cachedInputTokens)} read from cache`} />
          <Stat label="Read discount" value={money(totals.readSavingsUsd)} detail="Below plain input rates" />
          <Stat label="Write premium" value={signedMoney(totals.writePremiumUsd)} detail={`${tokens(totals.cacheWriteTokens)} written`} />
          <Stat label="Net cache effect" value={<span className={deltaClass(-totals.netSavingsUsd)}>{money(Math.abs(totals.netSavingsUsd))} {totals.netSavingsUsd >= 0 ? "lower" : "higher"}</span>} detail="Read discount minus write premium" />
        </div>
        {totals.unknownDurationWriteTokens > 0 ? (
          <p className="cost-lab-note mt-3"><TriangleAlert className="h-4 w-4" aria-hidden />{tokens(totals.unknownDurationWriteTokens)} of cache writes have no recorded duration, so they are priced at the model's default write rate rather than an invented split.</p>
        ) : null}
        <div className="table-wrap mt-3">
          <table className="cost-lab-table">
            <thead><tr><th>{dimension === "byModel" ? "Model" : dimension === "bySource" ? "Source" : "Repo"}</th><th className="numeric">Input</th><th className="numeric">Hit rate</th><th className="numeric">Read discount</th><th className="numeric">Write premium</th></tr></thead>
            <tbody>
              {cache[dimension].map((row: CacheInsightRow) => (
                <tr key={row.id}>
                  <td className="font-medium">{dimension === "bySource" ? sourceLabel(row.id as Session["sourceClient"]) : row.label}</td>
                  <td className="numeric">{compactNumber(row.inputTokens)}</td>
                  <td className="numeric">{percent(row.hitRate)}</td>
                  <td className="numeric">{money(row.readSavingsUsd)}</td>
                  <td className="numeric">{signedMoney(row.writePremiumUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function TaskPanel({ tasks, onOpenSession }: { tasks: CostAnalysisResponse["tasks"]; onOpenSession: (sessionId: string) => void }) {
  return (
    <div className="panel">
      <div className="panel-heading">
        <div>
          <h2>Cost per session</h2>
          <p className="text-sm text-slate-400">One task can span several sessions. These estimates cover individual sessions.</p>
        </div>
      </div>
      <div className="p-4">
        <div className="page-summary-panel">
          <Stat label="Median session" value={money(tasks.medianCostUsd)} detail={`p90 ${money(tasks.p90CostUsd)}`} />
          <Stat label="Average session" value={money(tasks.meanCostUsd)} detail={`${count(tasks.pricedTaskCount, "priced session")}${tasks.unpricedTaskCount ? ` · ${tasks.unpricedTaskCount} unpriced` : ""}`} />
          <Stat label="Per prompt" value={money(tasks.costPerPromptUsd)} />
          <Stat label="Per file edit" value={money(tasks.costPerEditUsd)} />
        </div>
        {tasks.top.length ? (
          <div className="table-wrap mt-3">
            <table className="cost-lab-table">
              <thead><tr><th>Most expensive tasks</th><th>Repo</th><th>Source</th><th className="numeric">Cost</th></tr></thead>
              <tbody>
                {tasks.top.map((task) => (
                  <tr key={task.sessionId}>
                    <td>
                      <button className="row-link-button cost-lab-task" type="button" onClick={() => onOpenSession(task.sessionId)} title={task.title ?? task.sessionId}>
                        {task.title ? truncateText(task.title.replace(/\s+/g, " "), 160) : `Untitled session · ${sessionShortId(task.sessionId)}`}
                      </button>
                      <div className="cost-lab-muted">{formatDateTime(task.startedAt)} · {count(task.userPromptCount, "prompt")}</div>
                    </td>
                    <td>{task.repoName}</td>
                    <td>{sourceLabel(task.sourceClient)}</td>
                    <td className="numeric">{money(task.costUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="mt-3 text-sm text-slate-400">No priced sessions in this view.</p>}
      </div>
    </div>
  );
}

function CommitPanel({ commits }: { commits: CostAnalysisResponse["commits"] }) {
  const total = commits.matchedCostUsd + commits.unmatchedCostUsd;
  return (
    <div className="panel">
      <div className="panel-heading">
        <div>
          <h2 className="cost-lab-title"><GitCommitHorizontal className="h-4 w-4" aria-hidden />Cost per commit <span className="status-badge badge-warning">Estimate</span></h2>
          <p className="text-sm text-slate-400">Spend goes to the next local commit in the same repo within {commits.windowHours} hours. The rest stays unmatched.</p>
        </div>
      </div>
      <div className="p-4">
        {commits.status !== "ok" ? (
          <p className="text-sm text-slate-400">{commits.status === "no_repos" ? "No Git repositories were detected for this view." : "Commit history wasn't read for this view."}</p>
        ) : (
          <>
            <div className="page-summary-panel">
              <Stat label="Commits with spend" value={compactNumber(commits.commitsWithSpend)} detail={`of ${count(commits.commitCount, "local commit")}`} />
              <Stat label="Median per commit" value={money(commits.medianCostPerCommitUsd)} />
              <Stat label="Matched spend" value={money(commits.matchedCostUsd)} detail={total ? `${percent(commits.matchedCostUsd / total)} of priced spend` : undefined} />
              <Stat label="Unmatched spend" value={money(commits.unmatchedCostUsd)} detail={count(commits.unmatchedRequests, "request")} />
            </div>
            {commits.rows.length ? (
              <div className="table-wrap mt-3">
                <table className="cost-lab-table">
                  <thead><tr><th>Commit</th><th>Repo</th><th className="numeric">Sessions</th><th className="numeric">Cost</th></tr></thead>
                  <tbody>
                    {commits.rows.map((row) => (
                      <tr key={`${row.repoName}-${row.sha}`}>
                        <td>
                          <div className="cost-lab-task" title={row.subject}>{row.subject || "(no subject)"}</div>
                          <div className="cost-lab-muted"><code>{row.sha.slice(0, 8)}</code> · {formatDateTime(row.committedAt)}</div>
                        </td>
                        <td>{row.repoName}</td>
                        <td className="numeric">{row.sessionCount}</td>
                        <td className="numeric">{money(row.knownCostUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="mt-3 text-sm text-slate-400">No commits followed this usage closely enough to attribute spend.</p>}
            {[`Read ${count(commits.reposRead, "repo")} of ${commits.reposConsidered}.`, ...commits.notes].map((note) => <p className="mt-2 text-xs text-slate-400" key={note}>{note}</p>)}
          </>
        )}
      </div>
    </div>
  );
}

function HistoricalPanel({ analysis }: { analysis: CostAnalysisResponse }) {
  const historical = analysis.historical;
  const delta = historical.historicalCostUsd - historical.currentCostUsd;
  const changed = historical.rows.filter((row) => Math.abs(row.historicalCostUsd - row.currentCostUsd) >= 0.000001);
  return (
    <div className="panel">
      <div className="panel-heading">
        <div>
          <h2 className="cost-lab-title"><History className="h-4 w-4" aria-hidden />Historical pricing</h2>
          <p className="text-sm text-slate-400">Current rates vs the rates in effect on each request's date. Custom overrides always apply.</p>
        </div>
      </div>
      <div className="p-4">
        <div className="page-summary-panel">
          <Stat label="At current rates" value={money(historical.currentCostUsd)} />
          <Stat label="At rates on request date" value={money(historical.historicalCostUsd)} />
          <Stat label="Difference" value={<span className={deltaClass(delta)}>{signedMoney(delta)}</span>} detail={count(historical.comparableRequests, "request")} />
        </div>
        {changed.length ? (
          <div className="table-wrap mt-3">
            <table className="cost-lab-table">
              <thead><tr><th>Model</th><th className="numeric">Current</th><th className="numeric">On request date</th><th className="numeric">Change</th></tr></thead>
              <tbody>
                {changed.slice(0, 8).map((row) => (
                  <tr key={row.model}>
                    <td className="font-medium">{row.model}</td>
                    <td className="numeric">{money(row.currentCostUsd)}</td>
                    <td className="numeric">{money(row.historicalCostUsd)}</td>
                    <td className={`numeric ${deltaClass(row.historicalCostUsd - row.currentCostUsd)}`}>{signedMoney(row.historicalCostUsd - row.currentCostUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="mt-3 text-sm text-slate-400">No rate changes affect the usage in this view.</p>}
        {historical.undatedRequests ? <p className="mt-2 text-xs text-slate-400">{count(historical.undatedRequests, "request")} without a recorded date use current rates.</p> : null}
      </div>
    </div>
  );
}

function CoveragePanel({ coverage }: { coverage: CostAnalysisResponse["coverage"] }) {
  const statuses = Object.keys(coverageLabels) as PricingCoverageStatus[];
  return (
    <div className="panel">
      <div className="panel-heading">
        <div>
          <h2 className="cost-lab-title"><Sparkles className="h-4 w-4" aria-hidden />Pricing coverage</h2>
          <p className="text-sm text-slate-400">How each request in this view was priced</p>
        </div>
      </div>
      <div className="p-4">
        <ul className="coverage-legend">
          {statuses.map((status) => (
            <li key={status} title={coverageLabels[status].detail}>
              <span className={`status-badge badge-${coverageLabels[status].tone}`}>{coverageLabels[status].label}</span>
              <span>{count(coverage.byStatus[status].requests, "request")} · {percent(shareOf(coverage.byStatus[status].totalTokens, statuses.reduce((sum, key) => sum + coverage.byStatus[key].totalTokens, 0)))} of tokens</span>
            </li>
          ))}
        </ul>
        <div className="table-wrap mt-3">
          <table className="cost-lab-table">
            <thead><tr><th>Model</th><th>Coverage</th><th className="numeric">Requests</th><th className="numeric">Cost</th></tr></thead>
            <tbody>
              {coverage.rows.map((row) => (
                <tr key={`${row.billing}:${row.model}`}>
                  <td className="font-medium">
                    {row.model}
                    {row.billing === "copilot" ? <span className="cost-lab-muted"> · Copilot rates</span> : null}
                    {row.pricedAs ? <div className="cost-lab-muted">priced as {row.pricedAs}</div> : null}
                  </td>
                  <td><span className={`status-badge badge-${coverageLabels[row.status].tone}`} title={coverageLabels[row.status].detail}>{coverageLabels[row.status].label}</span></td>
                  <td className="numeric">{compactNumber(row.requestCount)}</td>
                  <td className="numeric">
                    {row.status === "unknown" ? "Not priced" : money(row.knownCostUsd)}
                    {row.status !== "unknown" && row.unpricedRequests ? <div className="cost-lab-muted">{row.unpricedRequests} unpriced</div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Tabs<T extends string>({ value, onChange, label, options }: { value: T; onChange: (value: T) => void; label: string; options: Array<[T, string]> }) {
  return (
    <div className="breakdown-tabs" role="group" aria-label={label}>
      {options.map(([option, text]) => (
        <button key={option} type="button" className={value === option ? "active" : ""} aria-pressed={value === option} onClick={() => onChange(option)}>{text}</button>
      ))}
    </div>
  );
}

function Stat({ label, value, detail }: { label: string; value: React.ReactNode; detail?: React.ReactNode }) {
  return (
    <div className="mini-stat">
      <div className="mini-stat-label">{label}</div>
      <div className="mini-stat-value">{value}</div>
      {detail ? <div className="mini-stat-detail">{detail}</div> : null}
    </div>
  );
}

function reconciliationNote(analysis: CostAnalysisResponse): React.ReactNode {
  const gap = analysis.totals.knownCostUsd - analysis.totals.dashboardKnownCostUsd;
  if (Math.abs(gap) < 0.01) return null;
  const dashboard = analysis.totals.dashboardKnownCostUsd;
  // Name only the causes present in this view, most likely first.
  const causes = [
    analysis.pricingMode === "historical" ? "Cost lab uses the rates in effect on each request date while the dashboard uses current rates" : "",
    analysis.totals.unpricedRequests > 0 ? `Cost lab counts known requests in partially priced sessions (${count(analysis.totals.unpricedRequests, "request")} unpriced)` : "",
    analysis.granularity.session.sessions > 0 ? `Cost lab estimates ${count(analysis.granularity.session.sessions, "session")} from totals because request details are missing` : "",
  ].filter(Boolean);
  return <p className="cost-lab-note mx-4 mb-4"><TriangleAlert className="h-4 w-4" aria-hidden />Cost lab shows {money(analysis.totals.knownCostUsd)} here; the dashboard shows {money(dashboard)}. {causes.length ? `${causes.join("; ")}.` : "Request-level repricing rounds differently from session totals."}</p>;
}

function granularityDetail(analysis: CostAnalysisResponse): string {
  const { model_slice: slices, session } = analysis.granularity;
  if (!slices.sessions && !session.sessions) return "Every session priced request by request";
  return [slices.sessions ? `${count(slices.sessions, "session")} by model slice` : "", session.sessions ? `${count(session.sessions, "session")} as a whole` : ""].filter(Boolean).join(" · ");
}

function shareOf(part: number, total: number): number {
  return total ? part / total : 0;
}

function signedMoney(value: number): string {
  if (Math.abs(value) < 0.005) return money(0);
  return `${value > 0 ? "+" : "−"}${money(Math.abs(value))}`;
}

/** Spend going up reads as attention, going down as good. */
function deltaClass(value: number): string {
  if (Math.abs(value) < 0.005) return "";
  return value > 0 ? "delta-up" : "delta-down";
}

function shortDate(value: string): string {
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}
