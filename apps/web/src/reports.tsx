import React from "react";
import { resolvePricingForModel, type CostAnalysisResponse, type EfficiencyResponse, type ReductionReport } from "@repospend/types";
import { apiFetch, preferenceKey, publicDemo } from "./demo";
import { hasPricedUsage } from "./format";
import { createReportCache, type PreparedRequest } from "./report-cache";

async function fetchReport<T>(url: string, signal: AbortSignal, prepared?: PreparedRequest): Promise<T> {
  // The local server scans for open views first and stops reading for requests the browser drops.
  const init: RequestInit = { signal };
  if (prepared) {
    const headers = { "X-RepoSpend-Report": crypto.randomUUID() };
    init.headers = { ...headers, "X-RepoSpend-Priority": "background" };
    // A page that joins this request waits for it now, so the server must stop putting other views ahead of it.
    prepared.opened = () => void apiFetch("/api/reports/opened", { method: "POST", headers }).catch(() => undefined);
  }
  const response = await apiFetch(url, init);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`.trim());
  return response.json();
}

export type RtkReport = ReductionReport | { status: "missing" | "not-detected" } | null;
export const rtkUnreadable = "RTK history could not be read. Check file access and database compatibility.";
export const analysisReports = createReportCache<CostAnalysisResponse>(fetchReport);
export const efficiencyReports = createReportCache<EfficiencyResponse | null>(fetchReport);
export const rtkReports = createReportCache<RtkReport>(async (url, signal, prepared) => {
  const report = await fetchReport<RtkReport | { status: "unreadable" }>(url, signal, prepared);
  // A failed read, not a result: the cache keeps the last good report and its time.
  if (report && "status" in report && report.status === "unreadable") throw new Error(rtkUnreadable);
  return report as RtkReport;
});

export const efficiencyKey = (query: string) => "/api/efficiency?" + query;
export const rtkKey = (query: string) => "/api/rtk?" + query;
export type Comparison = { targets: string[]; from: string };
export function analysisKey(query: string, pricingMode: CostAnalysisResponse["pricingMode"], { targets, from }: Comparison): string {
  const params = new URLSearchParams(query);
  if (pricingMode === "historical") params.set("pricing", "historical");
  if (targets[0]) params.set("whatIf", targets[0]);
  for (const target of targets.slice(1)) params.append("compare", target);
  if (targets[0] && from) params.set("whatIfFrom", from);
  return "/api/analysis?" + params;
}

export const costLabChoiceKey = preferenceKey("repospend.costLab.v1");
function savedComparison(): Comparison {
  const start: Comparison = { targets: publicDemo ? ["gpt-6.3-astra", "claude-opus-5-6", "gemini-4-neon"] : [], from: "" };
  try {
    const saved = JSON.parse(localStorage.getItem(costLabChoiceKey) ?? "{}");
    const targets = Array.isArray(saved.targets) ? saved.targets.filter((id: unknown) => typeof id === "string").slice(0, 3) : [];
    return { targets: targets.length ? targets : start.targets, from: typeof saved.from === "string" ? saved.from : "" };
  } catch { return start; }
}
/** The chosen models, or the first current model this view has not used. A choice from Value Index need not be a recommended one. */
export function startingTargets(saved: string[], analysis: Pick<CostAnalysisResponse, "recommendedModels" | "whatIfModels" | "coverage">): string[] {
  if (saved.length) return saved;
  // A dated or provider-prefixed ID counts as the model it is priced as: replaying it there shows no difference. Only the IDs matter here, not the rates.
  const cards = Object.fromEntries(analysis.whatIfModels.map((id) => [id, { inputPerMillion: 1, outputPerMillion: 1 }]));
  const used = new Set(analysis.coverage.rows.map(({ model }) => resolvePricingForModel(model, cards).sourceModel ?? model));
  const pick = analysis.recommendedModels.find((id) => !used.has(id)) ?? analysis.recommendedModels[0];
  return pick ? [pick] : [];
}
/**
 * The comparison this result allows: choices the scope no longer has are dropped, and an opening one gets a default.
 * Returns the same object when nothing changes.
 */
export function settleComparison(choice: Comparison, analysis: Pick<CostAnalysisResponse, "recommendedModels" | "whatIfModels" | "coverage">, opening: boolean): Comparison {
  const known = choice.targets.filter((id) => analysis.whatIfModels.includes(id));
  const targets = opening ? startingTargets(known, analysis) : known;
  const from = analysis.coverage.rows.some((row) => row.model === choice.from) ? choice.from : "";
  return from === choice.from && targets.join() === choice.targets.join() ? choice : { targets, from };
}

/** Where Cost lab opens: the saved or default comparison, as far as cached results already settle it. */
export function openingComparison(query: string, generation: unknown): { choice: Comparison; settled: boolean } {
  let choice = savedComparison();
  // Settling can change the request once, for a default or a choice this scope no longer has.
  for (let step = 0; step < 3; step += 1) {
    const hit = analysisReports.read(analysisKey(query, "current", choice), generation);
    if (!hit || !hasPricedUsage(hit.data.totals)) return { choice, settled: false };
    const next = settleComparison(choice, hit.data, true);
    if (next === choice) return { choice, settled: true };
    choice = next;
  }
  return { choice, settled: false };
}

type Prepare = (query: string, generation: unknown, stopped: AbortSignal) => Promise<unknown>;
async function ensure<T>(cache: ReturnType<typeof createReportCache<T>>, key: string, generation: unknown): Promise<void> {
  const hit = cache.read(key, generation);
  if (!hit || hit.stale) await cache.load(key, generation, true);
}
const prepareCostLab: Prepare = async (query, generation, stopped) => {
  for (let step = 0; step < 3 && !stopped.aborted; step += 1) {
    const { choice, settled } = openingComparison(query, generation);
    const key = analysisKey(query, "current", choice);
    await ensure(analysisReports, key, generation);
    const totals = analysisReports.read(key, generation)?.data.totals;
    if (settled || stopped.aborted || !totals || !hasPricedUsage(totals)) return;
  }
};
const prepareEfficiency: Prepare = (query, generation) => ensure(efficiencyReports, efficiencyKey(query), generation);
const prepareRtk: Prepare = (query, generation) => ensure(rtkReports, rtkKey(query), generation);

/**
 * Prepares the other reports for exactly the selected scope, one at a time, once the open view has its data.
 * Pages share these caches, so opening one uses the finished result or joins the request in flight.
 */
export function usePreparedReports({ query, generation, ready, view }: { query: string; generation: unknown; ready: boolean; view: string }): void {
  const openView = React.useRef(view);
  openView.current = view;
  React.useEffect(() => () => [analysisReports, efficiencyReports, rtkReports].forEach((cache) => cache.abandon()), [query, generation]);
  React.useEffect(() => {
    if (!ready) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      const steps: Array<[string, Prepare]> = [["costLab", prepareCostLab], ["efficiency", prepareEfficiency], ["rtk", prepareRtk]];
      // The open page's own report first, so nothing competes with it.
      steps.sort(([a], [b]) => Number(b === openView.current) - Number(a === openView.current));
      for (const [, prepare] of steps) {
        if (stop.signal.aborted) return;
        // A page that opens this report asks again and shows its own error.
        await prepare(query, generation, stop.signal).catch(() => undefined);
      }
    });
    return () => { clearTimeout(timer); stop.abort(); };
  }, [query, generation, ready]);
}

/** Shows the last result for this exact scope at once and refreshes it in place when it is over a minute old. */
export function useCachedReport<T>(cache: ReturnType<typeof createReportCache<T>>, url: string, generation: unknown) {
  type State = { url: string; generation: unknown; data: T | undefined; at: number | undefined; busy: boolean; error: string | undefined };
  const fromCache = (): State => {
    const hit = cache.read(url, generation);
    return { url, generation, data: hit?.data, at: hit?.at, busy: !hit || hit.stale, error: undefined };
  };
  const [stored, setState] = React.useState(fromCache);
  // State from another scope or generation is ignored during render, so its numbers never paint for this one.
  const state = stored.url === url && stored.generation === generation ? stored : fromCache();
  const [attempt, retry] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    const hit = cache.read(url, generation);
    setState({ url, generation, data: hit?.data, at: hit?.at, busy: !hit || hit.stale, error: undefined });
    if (hit && !hit.stale) return;
    let live = true;
    cache.load(url, generation).then(
      (data) => live && setState({ url, generation, data, at: Date.now(), busy: false, error: undefined }),
      (error: unknown) => live && setState((current) => ({ ...current, busy: false, error: error instanceof Error ? error.message : String(error) })),
    );
    return () => {
      live = false;
    };
  }, [cache, url, generation, attempt]);
  return { data: state.data, at: state.at, busy: state.busy, error: state.error, retry };
}

export function ReportStatus({ at, busy, error, retry }: { at?: number | undefined; busy: boolean; error?: string | undefined; retry: () => void }) {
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
