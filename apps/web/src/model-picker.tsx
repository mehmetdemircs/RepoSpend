import React from "react";
import { Search, X } from "lucide-react";
import { modelProviderLabel } from "./selectors";
import { modelName } from "./ui-utils";

export function provider(id: string) {
  const label = modelProviderLabel(id);
  return label === "Claude" ? "Anthropic" : label;
}
export function matchesModel(id: string, query: string) {
  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const haystack = normalize(id + " " + provider(id));
  return query.trim().split(/\s+/).every(word => haystack.includes(normalize(word)));
}

/** Options keep the order they are given; `order` says what it is. `onClose` marks a picker opened in place of a button, which gets focus back unless the user moved on. */
export function ModelPicker({label, note, options, value, change, placeholder, order, disabled = false, onClose}: {
  label:string; note?:string; options:string[]; value:string; change:(id:string)=>void; placeholder:string; order:string; disabled?:boolean; onClose?:(refocus:boolean)=>void;
}) {
  const id = React.useId();
  const [query, search] = React.useState("");
  const [open, show] = React.useState(false);
  const [index, highlight] = React.useState(0);
  const input = React.useRef<HTMLInputElement>(null);
  const results = options.filter(x => matchesModel(x, query));
  const current = Math.min(index, results.length-1);
  const active = id + "-" + current;
  React.useEffect(() => {
    if (open) document.getElementById(active)?.scrollIntoView({block:"nearest"});
  },[active, open, query]);
  function close(refocus = true) { show(false); search(""); highlight(0); onClose?.(refocus); }
  function pick(option:string) { change(option); close(); }
  React.useEffect(() => { if (onClose) input.current?.focus(); }, []);
  return <div className={"model-picker" + (value ? " has-value" : "")} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))close(false)}}>
    <label htmlFor={id}>{label}{note && <small> {note}</small>}</label>
    <div className="picker-field">
      <Search size={16} aria-hidden/>
      <input id={id} ref={input} role="combobox" disabled={disabled} aria-expanded={open} autoComplete="off" aria-autocomplete="list"
        aria-controls={open?id+"-list":undefined} aria-activedescendant={open && current>=0?active:undefined}
        value={open?query:value&&modelName(value)} placeholder={open?"Type to search…":placeholder}
        onClick={()=>show(true)} onFocus={()=>show(true)}
        onChange={e=>{search(e.target.value);highlight(0);show(true)}}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing)return;
          if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close()}
          if(e.key==="ArrowDown"||e.key==="ArrowUp"){
            e.preventDefault();show(true);
            highlight(open?Math.max(0,Math.min(results.length-1,current+(e.key==="ArrowDown"?1:-1))):0);
          }
          if(e.key==="Enter" && open){e.preventDefault();const option=results[current];if(option)pick(option)}
        }}/>
      {(value||query)&&<button type="button" aria-label={"Clear "+label} onClick={()=>{if(value)change("");search("");highlight(0);input.current?.focus()}}><X size={16}/></button>}
    </div>
    {open&&<div className="picker-menu">
      <div role="status">{results.length} {results.length===1?"match":"matches"} · {order}</div>
      <ul id={id+"-list"} role="listbox" aria-label={label}>
        {results.map((option,i)=><li key={option} id={id+"-"+i} role="option" aria-selected={option===value}
          className={i===current?"highlight":""} onPointerDown={e=>e.preventDefault()} onClick={()=>pick(option)}>
          <span>{modelName(option)}<small>{provider(option)} · {option}</small></span>
        </li>)}
      </ul>
      {!results.length&&<p>No matches. Try a shorter name.</p>}
    </div>}
  </div>
}
