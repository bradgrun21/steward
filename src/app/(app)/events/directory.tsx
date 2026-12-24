"use client";
import {EventVisibility} from "@/components/event-visibility";
import Link from "next/link";
import {useRouter,useSearchParams} from "next/navigation";
import { useState,useEffect } from "react";
import { inputClass } from "@/components/ui";
import { GroupSummary } from "@/components/nested-list";
import { directoryDays } from "@/lib/event-days";
import { Calendar } from "./calendar";
import type { CalendarRow as Row, EventMode } from "@/lib/event-calendar";
import { formatDate, isValidDate, addDays } from "@/lib/dates";

export function Directory({ rows, today, manage }: { manage:boolean; rows: Row[]; today: string }) {
  const params=useSearchParams();
  const mode:EventMode=params.get("view")==="month"?"Month":params.get("view")==="week"?"Week":"List";
  const raw=params.get("date")??"";
  const selected=isValidDate(raw)&&raw>="1001-01-01"&&raw<="9998-12-31"&&addDays(raw,0)===raw?raw:today;
  function navigate(next:EventMode,date:string){
    const url=new URL(window.location.href);
    url.searchParams.set("view",next.toLowerCase());
    url.searchParams.set("date",date);
    window.history.replaceState(null,"",url);
  }
  const [q, search] = useState("");
  const [site, choose] = useState("");
  const [day, pick] = useState("");
  const [view, filter] = useState("Upcoming");
  const router=useRouter();
  useEffect(()=>{
    const timer=setInterval(()=>{if(!document.hidden)router.refresh()},60000);
    return ()=>clearInterval(timer);
  },[router]);
  const [metric,focus]=useState("All");
  const counts={All:0,Ready:0,Review:0};
  const groups = new Map<string, Row[]>();
  const term=q.trim().toLowerCase();
  const filtered=rows.filter(r=>(!site||site===r.campus)&&(!term||[r.title,r.campus,r.location,...r.jobs.map(job=>job.title)].join(" ").toLowerCase().includes(term)));
  if(mode==="List") for (const r of filtered) {
    if (r.hidden !== (view==="Hidden")) continue;

    const dates = directoryDays(r, today, view, day);
    if (!dates.length) continue;

    counts.All++;
    counts[r.ready?"Ready":"Review"]++;
    if((metric==="Ready"&&!r.ready)||(metric==="Review"&&r.ready))continue;
    for (const date of dates) {
      const group = groups.get(date) ?? [];
      group.push(r);
      groups.set(date, group);
    }
  }
  const days = [...groups.keys()].sort();
  if (view === "Past") days.reverse();
  return <>
    <div role="group" aria-label="Event view" className="mb-4 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 sm:max-w-sm">
      {(["List","Month","Week"] as const).map(v=><button key={v} type="button" aria-pressed={mode===v}
        onClick={()=>navigate(v,mode==="List"&&day?day:selected)}
        className={"rounded-lg px-4 py-2 text-sm font-semibold "+(mode===v?"bg-white text-brand shadow-sm":"text-slate-600")}>{v}</button>)}
    </div>
    <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-[1fr_13rem_12rem]">
      <input type="search" className={inputClass + " col-span-2 sm:col-span-1"} aria-label="Search events" placeholder="Search events, rooms or tasks" value={q} onChange={e => search(e.target.value)} />
      <select className={inputClass + " min-w-0"} aria-label="Campus" value={site} onChange={e => choose(e.target.value)}>
        <option value="">All campuses</option>{[...new Set(rows.map(r => r.campus))].sort().map(c => <option key={c}>{c}</option>)}</select>
      <input aria-label="Event date" type="date" className={inputClass + " min-w-0"} value={mode==="List"?day:selected} onChange={e => { if(mode!=="List"){if(e.target.value)navigate(mode,e.target.value);return;} pick(e.target.value); filter(e.target.value ? "By date" : "Upcoming") }} />
    </div>
    {mode!=="List"?<Calendar mode={mode} rows={filtered} selected={selected} today={today} navigate={navigate}/> : <>
    <div className="mb-3 flex flex-wrap gap-1 text-sm">{["Upcoming", "7 days", "Past", "Hidden"].map(v =>
      <button type="button" key={v} aria-pressed={v === view} onClick={() => { filter(v); pick("");focus("All") }}
        className={"rounded-xl px-3 py-2 font-medium " + (view === v ? "bg-brand text-white" : "bg-white text-slate-700")}>{v}{v==="Hidden"?" · "+rows.filter(r=>r.hidden).length:""}</button>)}</div>
    {view==="Hidden"?<p className="mb-4 text-sm text-slate-600">No facilities work needed. These dates remain on the calendar.</p>:<div className="mb-4 grid grid-cols-3 gap-2" aria-label="Readiness">
      {(["All","Ready","Review"] as const).map(k=><button type="button" key={k} aria-pressed={metric===k} onClick={()=>focus(k)}
        className={"rounded-xl border bg-white p-3 text-left "+(metric===k?"border-teal-700 ring-1 ring-teal-700":"border-slate-200")}>
        <b className={"block text-2xl "+(k==="Ready"?"text-teal-800":k==="Review"?"text-amber-800":"text-slate-900")}>{counts[k]}</b>
        <span className="text-xs font-medium">{k==="Review"?"Needs attention":k==="All"?"Events":k}</span>
      </button>)}
    </div>}
    <div className="st-tree">{!days.length && <div className="p-5">No matching events. <button className="st-link" onClick={() => { pick(""); search(""); choose(""); filter("Upcoming");focus("All") }}>Reset filters</button></div>}
      {days.map((date, i) => {
        const items = groups.get(date)!;
        return <details key={date + view + site + q + metric} className="st-branch" open={i === 0 || !!q || !!day || metric==="Review"}>
          <GroupSummary icon="calendar" title={(date === today ? "Today · " : "") + formatDate(date)} count={items.length}
            summary={items.length === 1 ? items[0].title : [...new Set(items.map(r => r.campus))].join(" · ")} />
          <div className="st-contents">{items.map(r => <div className="flex flex-wrap items-center gap-1 pr-2" key={r.id}><Link href={"/events/" + r.id} className="st-leaf st-child min-w-0 flex-1">
            <span className="min-w-0 flex-1 space-y-1.5 py-1">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <b className="wrap-anywhere">{r.title}</b>
                <span className={"rounded-lg px-2 py-1 text-xs font-semibold "+(r.ready?"bg-emerald-100 text-emerald-900":r.status==="Unreviewed"?"bg-slate-100":"bg-amber-100 text-amber-900")}>{r.hidden?"Hidden":r.status}</span>
              </span>
              <small className="block font-normal text-slate-600">{[r.time,r.manual?"Manual":"",r.campus,r.location!==r.campus?r.location:""].filter(Boolean).join(" · ")}</small>
              {r.percent!==null&&<span className="flex items-center gap-3 text-xs font-medium">
                <span className="h-1.5 max-w-56 flex-1 overflow-hidden rounded-full bg-slate-100">
                  <span className="block h-full rounded-full bg-teal-600" style={{width:r.percent+"%"}}/>
                </span>
                {r.percent}% setup · {r.done}/{r.total}
              </span>}
              {r.detail&&<small className="block truncate font-normal text-slate-600">{r.detail}</small>}
            </span>›
          </Link>{manage&&<EventVisibility id={r.id} eventKey={r.eventKey} hidden={r.hidden} title={r.title+" · "+formatDate(r.day)+(r.allDay && r.end>r.day ? " – "+formatDate(r.end) : "")+" "+r.time}/>}</div>)}</div>
        </details>;
      })}
    </div>
    </>}
  </>;
}
