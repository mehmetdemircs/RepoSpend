import { demoNow } from "./demo";
import { analysisKey, analysisReports, costLabChoiceKey, openingComparison, ReportStatus, settleComparison, useCachedReport, type Comparison } from "./reports";
import { ModelPicker, provider } from "./model-picker";
import React from "react";
import { ArrowLeftRight, ChevronDown, FlaskConical, GitCommitHorizontal, History, ListChecks, TriangleAlert, X } from "lucide-react";
import type { CacheInsightRow, CostAnalysisResponse, PricingCoverageRow, PricingCoverageStatus, WeeklyDriverRow, WhatIfResult } from "@repospend/types";
import { compactNumber, costLabel, count, formatDateTime, hasPricedUsage, money, percent, tokens, unpricedUsage, usageCount, usageNote } from "./format";
import { ValueIndex } from "./value-index";
import { cacheShare, coverageText, notComparableReason, periodCost, signedMoney, weekReport, weeklyAdvice, weeklyAdviceIsWarning } from "./week-report";
import type { AgentActivity } from "@repospend/types";
import { downloadText, modelName, sourceLabel } from "./ui-utils";
import { sessionShortId, truncateText } from "./selectors";
import type { Session } from "./app-types";

type PricingMode = CostAnalysisResponse["pricingMode"];
type DriverDimension = "byModel" | "byRepo" | "bySource";
type CacheDimension = "byModel" | "bySource" | "byRepo";

const coverageLabels: Record<PricingCoverageStatus, { label: string; tone: string; detail: string }> = {
  exact: { label: "Exact", tone: "good", detail: "Bundled rate card for this exact model id." },
  inherited: { label: "Inherited", tone: "info", detail: "Priced with a related version or family card." },
  override: { label: "Custom rate", tone: "neutral", detail: "Priced with a rate you changed or added in Settings." },
  partial: { label: "Assumed rate", tone: "warning", detail: "Priced with an assumption, such as short-context rates when the request size is missing." },
  unknown: { label: "Unpriced", tone: "critical", detail: "No usable rate card or no input and output split, so this usage stays unpriced." },
  free: { label: "Free", tone: "good", detail: "OpenCode lists this exact model as free, or you set a server you run to $0 in Settings. Other providers keep their own rates." },
};

/** A model row can also hold both priced and unpriced requests; the legend counts those requests separately. */
const rowLabels: Record<PricingCoverageRow["status"], { label: string; tone: string; detail: string }> = {
  ...coverageLabels,
  mixed: { label: "Partly priced", tone: "warning", detail: "Some requests can't be priced. The cost is the known subtotal." },
};

const lifetimes: Record<string, string> = { "5m": "5-minute", "30m": "30-minute", "1h": "1-hour", "12h": "12-hour" };

/** Plain text for a What-if assumption code; undefined for the shared token-count note shown under every result. */
export function assumptionText(code: string): string | undefined {
  const [kind, first = "", second = ""] = code.split(":");
  if (kind === "same_token_counts") return undefined;
  if (kind === "cache_ttl" && first === "unrecorded") return "Cache writes without a recorded lifetime use this card's default write rate.";
  if (kind === "cache_ttl" && second === "unspecified") return `${lifetimes[first] ?? first} cache writes use this card's general write rate because it lists no lifetimes.`;
  if (kind === "cache_ttl") return `${lifetimes[first] ?? first} cache writes use the ${lifetimes[second] ?? second} rate because this card has no ${lifetimes[first] ?? first} rate.`;
  if (kind === "cache_writes_at_input_rate") return "Cache writes use the plain input rate because this card has no write rate.";
  if (kind === "cache_reads_at_input_rate") return "Cache reads use the plain input rate because this card has no cached rate.";
  if (kind === "inherited_pricing") return `${first} uses the ${second} rate card.`;
  if (kind === "assumed_short_context_rates") return `Usage without a recorded request size uses short-context ${first} rates.`;
  if (kind === "missing_long_context_pricing") return `Long requests use the ${first} base rates because no long-context card is saved.`;
  if (kind === "historical_pricing_untimed") return "Usage without a recorded date uses current rates.";
  if (kind === "local_zero") return `${code.slice("local_zero:".length)} counts as $0 because you run it yourself.`;
  if (kind === "free_model") return `${second} is free on OpenCode.`;
  return code.replaceAll("_", " ");
}

/** Recorded models, most tokens first. */
export function rankedModels(rows: Pick<PricingCoverageRow, "model" | "totalTokens">[]): string[] {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.model, (totals.get(row.model) ?? 0) + row.totalTokens);
  return [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([model]) => model);
}

/**
 * Local recalculation over the requests RepoSpend already scanned. Nothing here changes the dashboard's
 * stored estimates or pricing settings; switching modes only reprices in memory on the local server.
 */
export function CostLabPage({ query, refreshKey, onOpenSession, activity, initialSection }: { activity: AgentActivity[] | null; initialSection: string; query: string; refreshKey: number; onOpenSession: (sessionId: string) => void }) {
  const [pricingMode, setPricingMode] = React.useState<PricingMode>("current");
  // A prepared result already settles the opening comparison, so the first paint is the finished one.
  const [opening] = React.useState(() => openingComparison(query, refreshKey));
  const [choice, setChoice] = React.useState(opening.choice);
  // Settle the opening comparison once so the simulator opens with a result; a user who clears it keeps it empty.
  const settled = React.useRef(opening.settled);
  const [section, setSection] = React.useState(initialSection);
  // Only the user's own choices are saved, so a narrow filter never overwrites them.
  const choose = (targets: string[], from = choice.from) => {
    settled.current = true;
    setChoice({ targets, from });
    try { localStorage.setItem(costLabChoiceKey, JSON.stringify({ targets, from })); } catch { /* Storage can be disabled. */ }
  };

  const key = analysisKey(query, pricingMode, choice);
  const { data, at, busy, error, retry } = useCachedReport(analysisReports, key, refreshKey);
  // Simulations stay valid for the same requests and rates, whichever other models are being compared.
  const scope = JSON.stringify([query, pricingMode, choice.from, refreshKey]);
  const last = React.useRef<{ analysis: CostAnalysisResponse; key: string; scope: string; at: number | undefined }>();
  // Only a new comparison or rate choice keeps the last result on screen. Other filters or a rescan make it wrong.
  const requests = React.useRef({ query, refreshKey });
  if (requests.current.query !== query || requests.current.refreshKey !== refreshKey) {
    requests.current = { query, refreshKey };
    last.current = undefined;
  }
  if (data) last.current = { analysis: data, key, scope, at };
  React.useEffect(() => {
    if (!data) return;
    const next = settleComparison(choice, data, !settled.current && hasPricedUsage(data.totals));
    if (hasPricedUsage(data.totals)) settled.current = true;
    if (next !== choice) setChoice(next);
  }, [data]);

  // Without a result for these requests the tabs, rate choice and picked models stay, but no figure does.
  const shown = last.current;
  const analysis = shown?.analysis;
  const offered = React.useRef<string[]>([]);
  if (analysis) offered.current = analysis.recommendedModels;
  const outdated = shown !== undefined && shown.key !== key;
  // Labels follow the result actually shown, not the toggle, so a failed refresh never relabels old numbers.
  const modeLabel = (analysis?.pricingMode ?? pricingMode) === "historical" ? "rates in effect on each request's date" : "current rates";
  const reconciliation = analysis && reconciliationNote(analysis);
  const pending = <div className="panel empty-panel text-sm text-slate-400">{error ? "Not calculated. Use Retry above." : "Calculating…"}</div>;
  return (
    <section className={`cost-lab mt-4 space-y-3 ${outdated && busy ? "cost-lab-loading" : ""}`} aria-busy={busy}>
      <div className="breakdown-tabs lab-tabs" role="group" aria-label="Cost lab reports">
        {["Simulator","Value Index","Weekly changes","Cache","Cost per session & commit","Historical rates"].map(name=>
          <button type="button" key={name} className={section===name?"active":""} aria-pressed={section===name} onClick={()=>setSection(name)}>{name}</button>)}
      </div>
      <div className="panel cost-lab-header">
        <div className="pricing-strip">
          <p className="pricing-total">
            <strong>{!analysis ? "—" : costLabel({ estimatedCostUsd: hasPricedUsage(analysis.totals) ? analysis.totals.knownCostUsd : undefined, unpricedTokens: unpricedUsage(analysis.totals) })}</strong>{" "}
            <span>at {modeLabel}{analysis && unpricedUsage(analysis.totals) ? ` · ${analysis.totals.unpricedAggregates ? "some" : compactNumber(analysis.totals.unpricedRequests)} unpriced` : ""}</span>
          </p>
          <div className="breakdown-tabs" role="group" aria-label="Pricing used for this view">
            <button type="button" className={pricingMode === "current" ? "active" : ""} aria-pressed={pricingMode === "current"} onClick={() => setPricingMode("current")}>Current<span className="rate-word"> rates</span></button>
            <button type="button" className={pricingMode === "historical" ? "active" : ""} aria-pressed={pricingMode === "historical"} onClick={() => setPricingMode("historical")}>Rates on request date</button>
          </div>
          {shown ? !demoNow && <ReportStatus at={shown.at} busy={busy} error={error} retry={retry} /> : !error && <p className="report-status" role="status">Repricing local usage…</p>}
        </div>
        <details className="pricing-scope">
          <summary>Pricing details{reconciliation ? " · differs from the dashboard" : ""}</summary>
          <p>Your recorded usage, repriced on this computer. API-equivalent estimates, not your bill. The rate choice applies to Cost lab only; the rest of the dashboard uses current rates.{analysis && analysis.totals.pricedAggregates + analysis.totals.unpricedAggregates > 0 && ` ${aggregateMeaning}`}</p>
          {analysis && <div className="page-summary-panel">
            <Stat label="Priced requests" value={compactNumber(analysis.totals.pricedRequests)} detail={`${analysis.totals.pricedAggregates ? `+ ${count(analysis.totals.pricedAggregates, "priced aggregate")} ` : ""}in ${count(analysis.totals.sessionCount, "session")}`} />
            <Stat label="Unpriced requests" value={compactNumber(analysis.totals.unpricedRequests)} detail={unpricedUsage(analysis.totals) ? `${analysis.totals.unpricedAggregates ? `+ ${count(analysis.totals.unpricedAggregates, "unpriced aggregate")}. ` : ""}Left out of every total instead of guessed` : hasPricedUsage(analysis.totals) ? "Everything recorded has a rate" : "No token usage to price"} />
            <Stat label="Request-level detail" value={percent(shareOf(analysis.granularity.request.totalTokens, analysis.totals.totalTokens))} detail={granularityDetail(analysis)} />
            <Stat label="Priced tokens" value={percent(analysis.coverage.pricedTokenShare)} detail={`${tokens(analysis.totals.totalTokens)} in this view`} />
          </div>}
          {reconciliation}
        </details>
      </div>
      {!shown && error && <div className="panel error-state" role="alert">
        <TriangleAlert className="mt-0.5 h-5 w-5" aria-hidden />
        <div>
          <strong>Unable to run the local cost analysis.</strong>
          <p>{error}</p>
          <button type="button" className="button mt-2" onClick={retry}>Retry</button>
        </div>
      </div>}
      {section==="Weekly changes" ? analysis ? <WeeklyPanel weekly={analysis.weekly} mode={analysis.pricingMode} pending={outdated}/> : pending :
       section==="Value Index" ? <ValueIndex activity={activity} cards={outdated || !analysis?.totals.totalTokens ? [] : analysis.whatIfModels}
         replay={card=>{ choose([card]); setSection("Simulator"); }} /> :
       analysis?.totals.totalTokens === 0 ? (
        <div className="panel empty-panel">
          <div className="font-semibold">No token-bearing usage in this filtered view</div>
          <p className="mt-1 text-sm text-slate-400">Widen the date range or clear filters. Sessions without token data can't be repriced, so they never get an invented cost.</p>
        </div>
      ) : (
        <>
          {section==="Simulator" && <Simulator analysis={analysis} comparison={choice} choose={choose} offered={offered.current} current={shown?.scope === scope} failed={error !== undefined}/>}
          {section!=="Simulator" && !analysis && pending}
          {analysis && section==="Cache" && <CachePanel cache={analysis.cache} />}
          {analysis && section==="Cost per session & commit" && <div className="cost-lab-grid">
            <TaskPanel tasks={analysis.tasks} onOpenSession={onOpenSession} />
            <CommitPanel commits={analysis.commits} />
          </div>}
          {analysis && section==="Historical rates" && <div className="cost-lab-grid">
            <HistoricalPanel analysis={analysis} />
            <CoveragePanel coverage={analysis.coverage} />
          </div>}
        </>
      )}
    </section>
  );
}

const rowId = (model: string) => "sim-" + model.replace(/[^\w-]/g, "-");

/**
 * The selected models are the result rows, in the order they were picked. `current` is false while the shown analysis covers
 * other requests or rates. Without an analysis the rows and model list stay, and recorded models wait for the next result.
 */
export function Simulator({ analysis, comparison: { targets, from }, choose, offered, current, failed }: {
  analysis: CostAnalysisResponse | undefined; offered: string[]; comparison: Comparison; choose: (targets: string[], from?: string) => void; current: boolean; failed: boolean;
}) {
  const heading = React.useRef<HTMLHeadingElement>(null);
  const [changing, setChanging] = React.useState<string>();
  const [open, setOpen] = React.useState<string[]>([]);
  const [announcement, announce] = React.useState("");
  const results = current && analysis ? [analysis.whatIf, ...(analysis.comparisons ?? [])] : [];
  const rows = targets.map((target) => ({ target, result: results.find((result) => result?.targetModel === target) }));
  const compared = rows.flatMap(({ result }) => result && isComparable(result) ? [result] : []);
  // Every bar shares one scale: its own recorded cost is 100%, and the marker sits there on every row.
  const scale = Math.max(1, ...compared.map((result) => result.actualCostUsd > 0 ? result.simulatedCostUsd / result.actualCostUsd : 0));
  // Usage unpriced as recorded is left out of every row alike. Anything more is a gap in that model's own rates.
  const uneven = rows.filter(({ result }) => result).length > 1 && rows.some(({ result }) => result && result.excludedRequests + result.excludedAggregates > (result.baselineCoverage.unknown ?? 0) + (result.baselineCoverage.aggregates?.unknown ?? 0));
  const available = offered.filter((id) => !targets.includes(id));
  // Replaced or removed controls hand focus on instead of dropping it to the page.
  const refocus = React.useRef<string>();
  React.useEffect(() => {
    if (refocus.current) document.getElementById(refocus.current)?.focus();
    refocus.current = undefined;
  }, [changing, targets]);
  const set = (next: string[], message: string) => {
    choose(next);
    announce(`${message} ${next.length} of 3 selected.`);
  };
  return (
    <div className="panel simulator">
      <div className="sim-head">
        <h2 ref={heading} tabIndex={-1} className="cost-lab-title"><FlaskConical className="h-4 w-4" aria-hidden />What would another model cost?</h2>
        <div className="sim-controls">
          <ModelPicker label="Your usage" value={from} change={(value)=>choose(targets,value)} options={rankedModels(analysis?.coverage.rows ?? [])} placeholder="All models" order="Most used first" disabled={!analysis}/>
          <ModelPicker label="Add model" note={`${targets.length} of 3`} value="" change={(id)=>{ if (targets.length === 2) heading.current?.focus(); set([...targets,id], `${modelName(id)} added.`); }} options={available} placeholder={targets.length>=3?"Limit reached":"Search models"} order="Latest models by provider" disabled={targets.length>=3 || !offered.length}/>
        </div>
      </div>
      <p className="sr-only" role="status">{announcement}</p>
      {!targets.length ? <p className="sim-empty">{offered.length ? "Add up to three models to compare. Nothing is sent to a provider." : failed ? "Not calculated. Use Retry above." : "Calculating…"}</p> : (
        <table className="sim-table">
          <caption className="sr-only">Recorded cost and API-equivalent estimate for the usage each model could be compared on</caption>
          <thead><tr><th scope="col">Model</th><th scope="col" className="numeric">Recorded</th><th scope="col" className="numeric">Estimate</th><th scope="col">Difference from recorded</th><th scope="col" className="numeric">Compared</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          {rows.map(({ target, result }) => {
            const name = modelName(target);
            const expanded = open.includes(target) && result !== undefined;
            const detailId = rowId(target) + "-detail";
            const diff = result ? result.simulatedCostUsd - result.actualCostUsd : 0;
            return (
              <tbody className="sim-row" key={target}>
                <tr>
                  <th scope="row" className="sim-model">
                    {changing === target
                      ? <ModelPicker label={`Change ${name}`} value="" change={(id)=>{ refocus.current = rowId(id) + "-change"; set(targets.map((old)=>old===target?id:old), `${name} changed to ${modelName(id)}.`); }} options={available} placeholder={name} order="Latest models by provider" onClose={(back)=>{ if (back) refocus.current ??= rowId(target) + "-change"; setChanging(undefined); }}/>
                      : <><span title={target}>{name}</span><small>{provider(target)}</small></>}
                  </th>
                  {result && isComparable(result) ? <>
                    <td className="numeric sim-recorded" data-label="Recorded">{money(result.actualCostUsd)}</td>
                    <td className="numeric sim-estimate">{money(result.simulatedCostUsd)}</td>
                    <td className="sim-change">
                      <span><strong className={deltaClass(diff)}>{signedMoney(diff)}</strong>{result.actualCostUsd > 0 && <small>{percent(Math.abs(diff) / result.actualCostUsd)}{diff < 0 ? " lower" : diff > 0 ? " higher" : " change"}</small>}</span>
                      {result.actualCostUsd > 0 && <div className="sim-bar" aria-hidden title="The marker is the recorded cost">
                        <i className={diff > 0 ? "is-higher" : ""} style={{ width: `${100 * result.simulatedCostUsd / result.actualCostUsd / scale}%` }} /><b style={{ left: `${100 / scale}%` }} />
                      </div>}
                    </td>
                  </> : <td className="sim-none" colSpan={3}>{result ? "Not comparable: no usage has a rate on both sides" : failed ? "Not calculated. Use Retry above." : "Calculating…"}</td>}
                  <td className="numeric sim-compared" data-label="Compared">{result && <>{comparedText(result)}{result.excludedRequests + result.excludedAggregates > 0 ? <small>{usageNote(result.excludedRequests, result.excludedAggregates, "left out")}</small> : null}</>}</td>
                  <td className="sim-actions">
                    {result && <button type="button" aria-expanded={expanded} aria-controls={detailId} aria-label={`Details for ${name}`} title="Details" onClick={()=>setOpen(expanded?open.filter((id)=>id!==target):[...open,target])}><ChevronDown size={16} aria-hidden/></button>}
                    <button type="button" id={rowId(target) + "-change"} aria-label={`Change ${name}`} title="Change model" onClick={()=>setChanging(target)}><ArrowLeftRight size={16} aria-hidden/></button>
                    <button type="button" aria-label={`Remove ${name}`} title="Remove" onClick={()=>{ set(targets.filter((id)=>id!==target), `${name} removed.`); heading.current?.focus(); }}><X size={16} aria-hidden/></button>
                  </td>
                </tr>
                {expanded && <tr id={detailId} className="sim-detail"><td colSpan={6}><SimulationDetail result={result}/></td></tr>}
              </tbody>
            );
          })}
        </table>
      )}
      <p className="sim-note">
        {uneven && <strong>These rows can cover different usage, so judge each against its own recorded cost. </strong>}
        {compared.some((result) => result.actualCostUsd > 0) && "The marker on each bar is the recorded cost. "}
        Replays {demoNow ? "sample usage" : "your recorded usage"} with the same tokens and cache use. API-equivalent estimates, not a forecast.
      </p>
    </div>
  );
}

const aggregateMeaning = "An aggregate is a model or session total recorded without its separate requests.";
const isComparable = (result: WhatIfResult) => result.comparableRequests + result.comparableAggregates > 0;

/** "5 of 5 requests + 2 of 2 aggregates", naming only what was replayed. */
function comparedText(result: WhatIfResult): string {
  const part = (compared: number, excluded: number, noun: string) => `${compactNumber(compared)} of ${count(compared + excluded, noun)}`;
  const aggregates = result.comparableAggregates + result.excludedAggregates > 0;
  return [
    result.comparableRequests + result.excludedRequests > 0 || !aggregates ? part(result.comparableRequests, result.excludedRequests, "request") : "",
    aggregates ? part(result.comparableAggregates, result.excludedAggregates, "aggregate") : "",
  ].filter(Boolean).join(" + ");
}

export function SimulationDetail({ result }: { result: WhatIfResult }) {
  const aggregates = result.comparableAggregates + result.excludedAggregates > 0;
  return (
    <>
      <ul className="sim-assumptions">
        <li>{aggregates ? "Usage" : "Requests"} by pricing · recorded {coverageText(result.baselineCoverage)} · estimate {coverageText(result.targetCoverage)}</li>
        {aggregates && <li>{aggregateMeaning} It is repriced as one total.</li>}
        {result.excludedRequests + result.excludedAggregates > 0 && <li>{usageCount(result.excludedRequests, result.excludedAggregates)} left out: no rate for the recorded model or for this one.</li>}
        {result.assumptions.map(assumptionText).filter(Boolean).map((text) => <li key={text}>{text}</li>)}
      </ul>
      {isComparable(result) && <table className="sim-breakdown">
        <caption>By recorded model</caption>
        <thead>
          <tr><th scope="col">Recorded model</th><th scope="col" className="numeric">Requests</th>{aggregates && <th scope="col" className="numeric">Aggregates</th>}<th scope="col" className="numeric">Tokens</th><th scope="col" className="numeric">Recorded</th><th scope="col" className="numeric">Estimate</th><th scope="col" className="numeric">Difference</th></tr>
        </thead>
        <tbody>
          {result.rows.map((row) => (
            <tr key={row.model}>
              <th scope="row" title={row.model}>{modelName(row.model)}</th>
              <td className="numeric" data-label="Requests">{compactNumber(row.requests)}{row.excludedRequests ? <span className="cost-lab-muted"> ({row.excludedRequests} left out)</span> : null}</td>
              {aggregates && <td className="numeric" data-label="Aggregates">{compactNumber(row.aggregates)}{row.excludedAggregates ? <span className="cost-lab-muted"> ({row.excludedAggregates} left out)</span> : null}</td>}
              <td className="numeric" data-label="Tokens">{compactNumber(row.totalTokens)}</td>
              {row.requests + row.aggregates > row.excludedRequests + row.excludedAggregates ? <>
                <td className="numeric" data-label="Recorded">{money(row.actualCostUsd)}</td>
                <td className="numeric" data-label="Estimate">{money(row.simulatedCostUsd)}</td>
                <td className={`numeric ${deltaClass(row.simulatedCostUsd - row.actualCostUsd)}`} data-label="Difference">{signedMoney(row.simulatedCostUsd - row.actualCostUsd)}</td>
              </> : <td className="numeric" colSpan={3}>Not comparable</td>}
            </tr>
          ))}
        </tbody>
      </table>}
    </>
  );
}

function WeeklyPanel({ weekly, mode, pending }: { weekly: CostAnalysisResponse["weekly"]; mode: PricingMode; pending: boolean }) {
  const report = weekReport(weekly, mode, !!demoNow);
  const [copied, setCopied] = React.useState("");
  const [dimension, setDimension] = React.useState<DriverDimension>("byModel");
  const rows = weekly[dimension];
  const maxDelta = Math.max(...rows.map((row) => Math.abs(row.deltaUsd ?? 0)), 0);
  const empty = !weekly.current.sessionCount && !weekly.previous.sessionCount;
  return (
    <div className="panel">
      <div className="panel-heading">
        <div>
          <h2>Weekly change drivers</h2>
          <p className="text-sm text-slate-400">{shortDate(new Date(Date.parse(weekly.currentWeek.from) + 1).toISOString())}–{shortDate(weekly.currentWeek.to)} vs the 7 days before. Both weeks follow the selected end date.</p>
        </div>
      </div>
      {empty ? <p className="p-4 text-sm text-slate-400">No dated usage in the last two weeks of this view.</p> : (
        <div className="p-4">
          <div className="page-summary-panel">
            <Stat label="Previous 7 days" value={periodCost(weekly.previous.knownCostUsd, weekly.previous.coverage, weekly.previous.missingUsageSessions)} detail={<>{tokens(weekly.previous.totalTokens)} · {cacheShare(weekly.previous)} cache share<br />Pricing: {coverageText(weekly.previous.coverage)}</>} />
            <Stat label="Last 7 days" value={periodCost(weekly.current.knownCostUsd, weekly.current.coverage, weekly.current.missingUsageSessions)} detail={<>{tokens(weekly.current.totalTokens)} · {cacheShare(weekly.current)} cache share<br />Pricing: {coverageText(weekly.current.coverage)}</>} />
            <Stat label="Cost change" value={weekly.deltaUsd === undefined ? "Not comparable" : <span className={deltaClass(weekly.deltaUsd)}>{signedMoney(weekly.deltaUsd)}</span>} detail={weekly.deltaUsd === undefined ? notComparableReason(weekly) : weekly.previous.knownCostUsd ? `${weekly.deltaUsd >= 0 ? "+" : "−"}${percent(Math.abs(weekly.deltaUsd) / weekly.previous.knownCostUsd)} vs previous 7 days` : "Previous 7 days cost $0"} />
          </div>
          {weekly.previous.missingUsageSessions + weekly.current.missingUsageSessions > 0 && <p className="mt-3 text-sm">Sessions with missing token usage · previous {weekly.previous.missingUsageSessions} of {weekly.previous.sessionCount} · latest {weekly.current.missingUsageSessions} of {weekly.current.sessionCount}</p>}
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
          <div className="driver-heading">
            <div>
              <h3 className="font-semibold">Largest cost changes</h3>
              {rows.length > 0 && <p className="text-sm text-slate-400">Previous → latest, with each week's usage by how it was priced</p>}
            </div>
            <Tabs value={dimension} onChange={setDimension} label="Change driver dimension" options={[["byModel", "Model"], ["byRepo", "Repo"], ["bySource", "Source"]]} />
          </div>
          <ul className="driver-list">
            {rows.map((row) => <DriverRow key={row.id} row={row} dimension={dimension} maxDelta={maxDelta} />)}
          </ul>
          {rows.some((row) => row.deltaUsd === undefined) ? (
            <p className="mt-2 text-xs text-slate-400">Not comparable means a driver has unpriced usage or sessions missing usage in either week. Unpriced usage counts in tokens but not in cost.</p>
          ) : null}
        </div>
      )}
    </div>
  );
}

function DriverRow({ row, dimension, maxDelta }: { row: WeeklyDriverRow; dimension: DriverDimension; maxDelta: number }) {
  const label = dimension === "bySource" ? sourceLabel(row.id as Session["sourceClient"]) : row.label;
  const { deltaUsd } = row;
  const width = maxDelta && deltaUsd !== undefined ? Math.max(2, (Math.abs(deltaUsd) / maxDelta) * 100) : 0;
  return (
    <li className="driver-row">
      <div className="driver-label" title={label}>{label}</div>
      <div className="driver-bar" aria-hidden><div className={(deltaUsd ?? 0) >= 0 ? "driver-up" : "driver-down"} style={{ width: `${width}%` }} /></div>
      <div className={`driver-value ${deltaClass(deltaUsd ?? 0)}`}>{deltaUsd === undefined ? "Not comparable" : signedMoney(deltaUsd)}</div>
      <div className="driver-detail">{periodCost(row.previousCostUsd, row.previousCoverage, row.previousMissingUsageSessions)} → {periodCost(row.currentCostUsd, row.currentCoverage, row.currentMissingUsageSessions)}</div>
      <div className="driver-coverage">{coverageText(row.previousCoverage, row.previousMissingUsageSessions)} → {coverageText(row.currentCoverage, row.currentMissingUsageSessions)}</div>
    </li>
  );
}

export function CachePanel({ cache }: { cache: CostAnalysisResponse["cache"] }) {
  const [dimension, setDimension] = React.useState<CacheDimension>("byModel");
  const totals = cache.totals;
  const priced = hasPricedUsage(totals);
  const unpriced = unpricedUsage(totals);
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
          <Stat label="Cache hit rate" value={cacheShare(totals)} detail={totals.inputTokens ? `${tokens(totals.cachedInputTokens)} read from cache` : "No input split recorded"} />
          <Stat label="Read discount" value={money(priced ? totals.readSavingsUsd : undefined)} detail="Below plain input rates" />
          <Stat label="Write premium" value={priced ? signedMoney(totals.writePremiumUsd) : "Not priced"} detail={`${tokens(totals.cacheWriteTokens)} written`} />
          <Stat label="Net cache effect" value={priced ? <span className={deltaClass(-totals.netSavingsUsd)}>{money(Math.abs(totals.netSavingsUsd))} {totals.netSavingsUsd >= 0 ? "lower" : "higher"}</span> : "Not priced"} detail="Read discount minus write premium" />
        </div>
        {unpriced > 0 ? (
          <p className="cost-lab-note mt-3"><TriangleAlert className="h-4 w-4" aria-hidden />{usageCount(totals.unpricedRequests, totals.unpricedAggregates)} with cache activity {unpriced === 1 ? "has" : "have"} no usable rate and {unpriced === 1 ? "is" : "are"} left out of these amounts.</p>
        ) : null}
        {totals.unknownDurationWriteTokens > 0 ? (
          <p className="cost-lab-note mt-3"><TriangleAlert className="h-4 w-4" aria-hidden />{tokens(totals.unknownDurationWriteTokens)} of cache writes have no recorded duration, so they are priced at the model's default write rate rather than an invented split.</p>
        ) : null}
        {cache[dimension].length > 0 && <div className="table-wrap mt-3">
          <table className="cost-lab-table">
            <thead><tr><th>{dimension === "byModel" ? "Model" : dimension === "bySource" ? "Source" : "Repo"}</th><th className="numeric">Input</th><th className="numeric">Hit rate</th><th className="numeric">Read discount</th><th className="numeric">Write premium</th></tr></thead>
            <tbody>
              {cache[dimension].map((row: CacheInsightRow) => (
                <tr key={row.id}>
                  <td className="font-medium">{dimension === "bySource" ? sourceLabel(row.id as Session["sourceClient"]) : row.label}</td>
                  <td className="numeric">{compactNumber(row.inputTokens)}</td>
                  <td className="numeric">{cacheShare(row)}</td>
                  <td className="numeric">{money(hasPricedUsage(row) ? row.readSavingsUsd : undefined)}{hasPricedUsage(row) && unpricedUsage(row) ? <div className="cost-lab-muted">{usageNote(row.unpricedRequests, row.unpricedAggregates, "unpriced")}</div> : null}</td>
                  <td className="numeric">{hasPricedUsage(row) ? signedMoney(row.writePremiumUsd) : "Not priced"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
      </div>
    </div>
  );
}

export function TaskPanel({ tasks, onOpenSession }: { tasks: CostAnalysisResponse["tasks"]; onOpenSession: (sessionId: string) => void }) {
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
          <Stat label="Average session" value={money(tasks.meanCostUsd)} detail={`${count(tasks.pricedTaskCount, "fully priced session")}${tasks.partialTaskCount ? ` · ${tasks.partialTaskCount} partly priced, left out` : ""}${tasks.unpricedTaskCount ? ` · ${tasks.unpricedTaskCount} unpriced` : ""}`} />
          <Stat label="Per prompt" value={money(tasks.costPerPromptUsd)} />
          <Stat label="Per file edit" value={money(tasks.costPerEditUsd)} />
        </div>
        {tasks.top.length ? (
          <div className="table-wrap mt-3">
            <table className="cost-lab-table cost-lab-fit">
              <thead><tr><th>Most expensive sessions</th><th className="numeric">Cost</th></tr></thead>
              <tbody>
                {tasks.top.map((task) => (
                  <tr key={task.sessionId}>
                    <td>
                      <button className="row-link-button cost-lab-task" type="button" onClick={() => onOpenSession(task.sessionId)} title={task.title ?? task.sessionId}>
                        {task.title ? truncateText(task.title.replace(/\s+/g, " "), 160) : `Untitled session · ${sessionShortId(task.sessionId)}`}
                      </button>
                      <div className="cost-lab-muted">{task.repoName} · {sourceLabel(task.sourceClient)} · {formatDateTime(task.startedAt)} · {count(task.userPromptCount, "prompt")}</div>
                    </td>
                    <td className="numeric">{costLabel({ estimatedCostUsd: task.costUsd, unpricedTokens: unpricedUsage(task) })}{unpricedUsage(task) ? <div className="cost-lab-muted">{usageNote(task.unpricedRequests, task.unpricedAggregates, "unpriced")}</div> : null}</td>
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

export function CommitPanel({ commits }: { commits: CostAnalysisResponse["commits"] }) {
  const total = commits.matchedCostUsd + commits.unmatchedCostUsd;
  const matched = commits.matchedRequests + commits.matchedAggregates, matchedUnpriced = commits.matchedUnpricedRequests + commits.matchedUnpricedAggregates;
  const unmatched = commits.unmatchedRequests + commits.unmatchedAggregates, unmatchedUnpriced = commits.unmatchedUnpricedRequests + commits.unmatchedUnpricedAggregates;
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
              <Stat label="Matched spend" value={spendLabel(commits.matchedCostUsd, matched, matchedUnpriced)} detail={[total ? `${percent(commits.matchedCostUsd / total)} of priced spend` : "", matchedUnpriced ? usageNote(commits.matchedUnpricedRequests, commits.matchedUnpricedAggregates, "unpriced") : ""].filter(Boolean).join(" · ")} />
              <Stat label="Unmatched spend" value={spendLabel(commits.unmatchedCostUsd, unmatched, unmatchedUnpriced)} detail={usageCount(commits.unmatchedRequests, commits.unmatchedAggregates) + (unmatchedUnpriced ? ` · ${usageNote(commits.unmatchedUnpricedRequests, commits.unmatchedUnpricedAggregates, "unpriced")}` : "")} />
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
                        <td className="numeric">{spendLabel(row.knownCostUsd, row.requests + row.aggregates, unpricedUsage(row))}{unpricedUsage(row) ? <div className="cost-lab-muted">{usageNote(row.unpricedRequests, row.unpricedAggregates, "unpriced")}</div> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="mt-3 text-sm text-slate-400">{matched
              ? `${usageCount(commits.matchedRequests, commits.matchedAggregates)} matched a commit but can't be priced, so no commit has a known cost.`
              : "No commits followed this usage closely enough to attribute spend."}</p>}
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
  const { unpricedRequests, unpricedAggregates } = analysis.totals;
  const comparable = historical.comparableRequests + historical.comparableAggregates > 0;
  const historicalLabel = (cost: number) => costLabel({ estimatedCostUsd: comparable ? cost : undefined, unpricedTokens: unpricedUsage(analysis.totals) });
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
          <Stat label="At current rates" value={historicalLabel(historical.currentCostUsd)} />
          <Stat label="At rates on request date" value={historicalLabel(historical.historicalCostUsd)} />
          <Stat label="Difference" value={comparable ? <span className={deltaClass(delta)}>{signedMoney(delta)}</span> : "Not comparable"} detail={usageCount(historical.comparableRequests, historical.comparableAggregates, "priced ") + (unpricedUsage(analysis.totals) ? ` · ${usageNote(unpricedRequests, unpricedAggregates, "unpriced")}` : "")} />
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
        {historical.undatedRequests + historical.undatedAggregates > 0 ? <p className="mt-2 text-xs text-slate-400">{usageCount(historical.undatedRequests, historical.undatedAggregates)} without a recorded date use current rates.</p> : null}
      </div>
    </div>
  );
}

export function CoveragePanel({ coverage }: { coverage: CostAnalysisResponse["coverage"] }) {
  const statuses = Object.keys(coverageLabels) as PricingCoverageStatus[];
  const used = statuses.filter((status) => coverage.byStatus[status].requests + coverage.byStatus[status].aggregates > 0);
  const aggregates = coverage.rows.some((row) => row.aggregateCount > 0);
  return (
    <div className="panel">
      <div className="panel-heading">
        <div>
          <h2 className="cost-lab-title"><ListChecks className="h-4 w-4" aria-hidden />Pricing coverage</h2>
          <p className="text-sm text-slate-400">How the usage in this view was priced</p>
        </div>
      </div>
      <div className="p-4">
        <ul className="coverage-legend">
          {used.map((status) => (
            <li key={status}>
              <span className={`status-badge badge-${coverageLabels[status].tone}`}>{coverageLabels[status].label}</span>
              <span>{usageCount(coverage.byStatus[status].requests, coverage.byStatus[status].aggregates)} · {percent(shareOf(coverage.byStatus[status].totalTokens, statuses.reduce((sum, key) => sum + coverage.byStatus[key].totalTokens, 0)))} of tokens</span>
              <small>{coverageLabels[status].detail}</small>
            </li>
          ))}
        </ul>
        <div className="table-wrap mt-3">
          <table className="cost-lab-table">
            <thead><tr><th>Model</th><th>Coverage</th><th className="numeric">Requests</th>{aggregates && <th className="numeric">Aggregates</th>}<th className="numeric">Cost</th></tr></thead>
            <tbody>
              {coverage.rows.map((row) => (
                <tr key={`${row.billing}:${row.provider ?? ""}:${row.model}`}>
                  <td className="font-medium">
                    {row.model}
                    {row.provider ? <span className="cost-lab-muted"> · {row.provider}</span> : null}
                    {row.billing === "copilot" ? <span className="cost-lab-muted"> · Copilot rates</span> : null}
                    {row.pricedAs ? <div className="cost-lab-muted">priced as {row.pricedAs}</div> : null}
                  </td>
                  <td><span className={`status-badge badge-${rowLabels[row.status].tone}`} title={rowLabels[row.status].detail}>{rowLabels[row.status].label}</span></td>
                  <td className="numeric">{compactNumber(row.requestCount)}</td>
                  {aggregates && <td className="numeric">{compactNumber(row.aggregateCount)}</td>}
                  <td className="numeric">
                    {costLabel({ estimatedCostUsd: row.status === "unknown" ? undefined : row.knownCostUsd, unpricedTokens: unpricedUsage(row) })}
                    {row.status !== "unknown" && unpricedUsage(row) ? <div className="cost-lab-muted">{usageNote(row.unpricedRequests, row.unpricedAggregates, "unpriced")}</div> : null}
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
    unpricedUsage(analysis.totals) > 0 ? `the two views can leave out different usage (${usageCount(analysis.totals.unpricedRequests, analysis.totals.unpricedAggregates)} unpriced here)` : "",
    analysis.granularity.session.sessions > 0 ? `Cost lab estimates ${count(analysis.granularity.session.sessions, "session")} from totals because request details are missing` : "",
  ].filter(Boolean);
  return <p className="cost-lab-note mt-3"><TriangleAlert className="h-4 w-4" aria-hidden />Cost lab shows {money(analysis.totals.knownCostUsd)} here; the dashboard shows {money(dashboard)}. {causes.length ? `${causes.join("; ")}.` : "Request-level repricing rounds differently from session totals."}</p>;
}

function granularityDetail(analysis: CostAnalysisResponse): string {
  const { model_slice: slices, session } = analysis.granularity;
  if (!slices.sessions && !session.sessions) return "Every session priced request by request";
  return [slices.sessions ? `${count(slices.sessions, "session")} by model slice` : "", session.sessions ? `${count(session.sessions, "session")} as a whole` : ""].filter(Boolean).join(" · ");
}

function shareOf(part: number, total: number): number {
  return total ? part / total : 0;
}

/** Commit spend: unknown only when all of its usage is unpriced, so free requests keep their known $0. */
export function spendLabel(costUsd: number, units: number, unpriced: number): string {
  return costLabel({ estimatedCostUsd: units > 0 && units === unpriced ? undefined : costUsd, unpricedTokens: unpriced });
}

/** Spend going up reads as attention, going down as good. */
function deltaClass(value: number): string {
  if (Math.abs(value) < 0.005) return "";
  return value > 0 ? "delta-up" : "delta-down";
}

function shortDate(value: string): string {
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}
