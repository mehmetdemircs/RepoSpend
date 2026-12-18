import React from "react";
import { normalizePricingModelId, type AgentActivity } from "@repospend/types";
import { snapshot } from "./value-snapshot";
import { count, tokens } from "./format";

const profiles = { Balanced: 5, Budget: 8, Performance: 0 };
export type Profile = keyof typeof profiles;
export const benchmarks = snapshot.flatMap(({name, provider, rows}) => {
  const model = normalizePricingModelId(name.replaceAll(" ", "-"));
  return rows.map(row => ({
    ...row, name, provider, model, qualified: row.frontier >= 30 && row.terminal >= 30,
    performance: (45 * row.frontier + 40 * row.terminal + 15 * row.automation) / 100,
  }));
});
export function score(row: typeof benchmarks[number], profile: Profile) {
  return row.performance - profiles[profile] * Math.log2(row.cost);
}

export function ValueIndex({ activity, cards, replay }: {
  activity: AgentActivity[]; cards: string[]; replay: (card: string) => void;
}) {
  const [profile, setProfile] = React.useState<Profile>("Balanced");
  const [model, setModel] = React.useState("");
  const [effort, setEffort] = React.useState("");
  const used = new Map<string, number>();
  let unknown = 0;
  const observed = new Map<string, number>();
  for (const group of activity) for (const r of group.efforts) {
    const id = normalizePricingModelId(r.model);
    if (r.effort.toLowerCase() === "unknown") unknown += r.requests;
    used.set(id, (used.get(id) ?? 0) + r.tokens);
    const key = id + "/" + r.effort.toLowerCase();
    observed.set(key, (observed.get(key) ?? 0) + r.requests);
  }
  const rows = benchmarks.filter(r => (!model || r.name === model) && (!effort || r.effort === effort))
    .sort((a,b) => Number(b.qualified) - Number(a.qualified) || score(b,profile) - score(a,profile));
  const best = rows.find(r => r.qualified);
  const [showUnranked, setShowUnranked] = React.useState(false);
  const unranked = rows.filter(r => !r.qualified).length;
  // Unranked rows stay one click away instead of lengthening the list (mostly on phones).
  const shown = showUnranked || unranked === rows.length ? rows : rows.filter(r => r.qualified);
  return <section className="panel p-4 space-y-3 text-sm">
    <h2 className="font-semibold">Model Value Index</h2>
    <details>
      <summary>Artificial Analysis · 13 Dec 2026 · {snapshot.length} models · {benchmarks.length} configurations · How scores work</summary>
      <p>Scores use 45% Code, 40% Terminal and 15% Tool use.
      {" "}{profile === "Performance" ? "Price has no weight." : "Each cost doubling from $1 per benchmark task subtracts " + profiles[profile] + " points. Each halving adds the same."}
      {" "}Ranking requires at least 30% on both Code and Terminal.</p></details>
    <p className="text-slate-400">Unranked configurations score below 30% on Code or Terminal, so they are collapsed after ranked ones.</p>
    <div className="review-controls">
      <label>Ranking<select value={profile} onChange={e=>setProfile(e.target.value as Profile)}>{Object.keys(profiles).map(p=><option key={p}>{p}</option>)}</select></label>
      <label>Model<select value={model} onChange={e=>setModel(e.target.value)}><option value="">All models</option>
        {snapshot.map(s=><option key={s.name}>{s.name}</option>)}</select></label>
      <label>Benchmark effort<select value={effort} onChange={e=>setEffort(e.target.value)}><option value="">All efforts</option>
        {[...new Set(benchmarks.map(b=>b.effort))].map(x=><option key={x}>{x}</option>)}</select></label>
    </div>
    <p className="review-lead" role="status">{best ? "First in this selection · " + best.name + " · " + best.effort + " · " + score(best,profile).toFixed(1) : rows.length ? "No qualifying configuration in this selection." : "No benchmark for this combination. Try another effort."}</p>
    <div className="review-controls">{[...used].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([id,total])=>{
      const match = benchmarks.find(r=>r.model===id);
      return match ? <button className="text-button" key={id} onClick={()=>{setModel(match.name);setEffort("")}}>Explore {match.name} · {tokens(total)}</button>
        : <span key={id}>{id} · {tokens(total)} · no exact benchmark</span>;
    })}</div>
    <p className="text-slate-400">Matches require the same model and effort. {unknown > 0 && <>{count(unknown,"request")} with unknown effort. </>}
      {cards.length ? "Try a rate card to replace Simulator targets and keep the same source tokens. Replay cannot predict changes in effort, quality or subscription charges." : "Replay needs priced models and recorded usage in this view."}</p>
    <div className="review-table" tabIndex={0} role="region" aria-label="Benchmark configurations">
      <table><thead><tr>{["Model · effort","Score","Code","Terminal","Tool use","USD / task","Matches","Simulator"].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{shown.map(r=>{
          const key = r.model + "/" + r.effort.toLowerCase();
          const n = observed.get(key);
          return <tr key={key}>
            <th scope="row">{r.name} · {r.effort}</th>
            <td data-label="Score" title={r.qualified ? undefined : "Below 30% on Code or Terminal"}>{r.qualified ? score(r,profile).toFixed(1) : "Unranked"}</td>
            <td data-label="Code">{r.frontier}%</td><td data-label="Terminal">{r.terminal}%</td><td data-label="Tool use">{r.automation}%</td><td data-label="USD / benchmark task">${r.cost < 0.1 ? r.cost.toFixed(3) : r.cost.toFixed(2)}</td>
            <td data-label="Matches">{n ? count(n,"request") : "—"}</td>
            <td data-label="Simulator">{cards.includes(r.model) ? <button className="text-button" aria-label={"Try rate card for " + r.name + " · " + r.effort} onClick={()=>replay(r.model)}>Try rate card</button> : cards.length ? "No rate card" : "Unavailable"}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <div className="flex flex-wrap items-center gap-3">
      {unranked > 0 && unranked < rows.length && <button className="button" aria-expanded={showUnranked} onClick={()=>setShowUnranked(!showUnranked)}>
        {showUnranked ? "Hide " + count(unranked, "unranked configuration") : "Show " + count(unranked, "unranked configuration")}
      </button>}
      <a className="text-button" href="https://repospend.com/value-index#method" target="_blank" rel="noreferrer">Online methodology and sources ↗</a>
    </div>
  </section>;
}
