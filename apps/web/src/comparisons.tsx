import React from "react";
import type { ApiData, MetricKey, ModelUsageRow, UsageGroup } from "./app-types";
import { count, money, tokens, percent } from "./format";
import { metricLabel, sourceLabel } from "./ui-utils";
import { matchesModel } from "./model-picker";

export function Rankings({data,models=false,metric,onPick,limit=5}:{
  data:ApiData;models?:boolean;metric:MetricKey;onPick:(id:string)=>void;limit?:number;
}){
  const items = models ? data.models : data.repos;
  const value = (row:UsageGroup) => row[metric] ?? 0;
  const sum = items.reduce((n,r)=>n+value(r),0);
  const ranked = items.filter(r=>value(r)>0).sort((a,b)=>value(b)-value(a)).slice(0,limit);
  const cost = metric==="estimatedCostUsd";
  return <section className={"panel rank-panel "+(models?"model-rank":"")}>
    <header><h2>{models?"Top models":"Top repos / folders"}</h2><small>{cost?"Known API equivalent":metricLabel(metric)}</small></header>
    {!ranked.length && <p className="scope-note">No positive values recorded for this metric.</p>}
    {ranked.map(r=><button key={r.id} className="rank-row" onClick={()=>onPick(r.id)} title={r.id}>
      <span>{r.label}{!models&&!r.verified&&!/folder/i.test(r.label)?" · folder":""}</span>
      <strong>{cost?money(value(r)):tokens(value(r))}</strong>
      <small>{percent(value(r)/sum)}</small>
      <span className="rank-track"><i style={{width:value(r)/sum*100+"%"}}/></span>
    </button>)}
  </section>
}

export function DailyTrend({days,axis}:{days:{id:string;totalTokens:number}[];axis:string[]}){
  if(axis.length<2)return null;
  const values = new Map(days.map(d=>[d.id,d.totalTokens]));
  const peak = axis.reduce((n,id)=>Math.max(values.get(id) ?? 0,n),1);
  return <div className="daily-trend" aria-label="Tokens per active UTC day" role="img">
    {axis.map(id=>{
      const value=values.get(id)??0;
      return <i key={id} style={{height:value/peak*100+"%"}} title={id+" · "+tokens(value)}/>;
    })}
  </div>
}

export function ModelComparison({data,rows,children}:{data:ApiData;rows:ModelUsageRow[];children:(filtered:ModelUsageRow[])=>React.ReactNode}){
  const [query,setQuery] = React.useState("");
  const [selection,select] = React.useState<string[]>([]);
  const filtered=rows.filter(row=>matchesModel(row.id,query));
  const chosen=rows.filter(row=>selection.includes(row.id));
  const axis=data.days.map(x=>x.id).filter(id=>!id.startsWith("unknown")).sort().slice(-30);
  return <>
    <section className="panel rank-panel">
      <header><h2>Compare models</h2><small>Pick up to three · search filters the table below</small></header>
      <input type="search" value={query} placeholder="Search models or providers…" aria-label="Search models or providers" onChange={e=>setQuery(e.target.value)}/>
      <div className="comparison-chips">
        {filtered.map(row=><button key={row.id} aria-pressed={chosen.includes(row)}
          disabled={chosen.length>=3&&!chosen.includes(row)}
          onClick={()=>select(chosen.includes(row)?selection.filter(id=>id!==row.id):[...chosen.map(r=>r.id),row.id])}>{row.label}</button>)}
        {!filtered.length && <span>No matching models</span>}
      </div>
      {chosen.length>0 && <button className="text-button" onClick={()=>select([])}>Clear comparison</button>}
      <div className="mix-grid">
        {chosen.map(row=>{
          const clients=new Map<string,number>();
          for(const session of data.sessions){
            for(const slice of session.modelUsage?.length?session.modelUsage:[session]){
              if((slice.model??"unknown-model")===row.id){
                const name=sourceLabel(session.sourceClient);
                clients.set(name,(clients.get(name)??0)+slice.totalTokens);
              }
            }
          }
          return <article key={row.id}>
            <h3>{row.label}</h3>
            <strong>{tokens(row.totalTokens)} · {money(row.estimatedCostUsd)} API equiv.</strong>
            <p>{row.inputTokens?percent(row.cacheRate):"—"} cache reads · {count(row.sessionCount, "session")}</p>
            {axis.length>1&&<><DailyTrend axis={axis} days={data.modelDays?.find(m=>m.model===row.id)?.days??[]}/>
              <small>Tokens · {axis[0]} – {axis.at(-1)} · active UTC days</small></>}
            {[...clients].sort((a,b)=>b[1]-a[1]).map(([name,n])=><p key={name}>{name} · {tokens(n)}</p>)}
          </article>
        })}
      </div>
    </section>
    {children(filtered)}
  </>
}
