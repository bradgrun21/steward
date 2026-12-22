"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/icon";
import { useWalkVoice } from "@/components/use-walk-voice";
import { guideHref, searchGuides, targetMatches, type Guide, type GuideTarget } from "@/lib/guides";
import { Kind, Mark } from "./parts";

function Search({value, change, label}:{value:string; change:(s:string)=>void; label:string}) {
  const voice = useWalkVoice(change);
  return <div>
    <div className="sg-search">
      <Icon name="search"/>
      <input type="search" placeholder={voice.listening ? "Listening…" : label} aria-label={label} value={value}
        onChange={e => {voice.stop(); change(e.target.value)}} maxLength={100}/>
      {voice.supported && <button className="sg-icon" aria-label={voice.listening ? "Stop listening" : "Search by voice"}
        aria-pressed={voice.listening} onClick={voice.listen}><Mark name={voice.listening ? "stop" : "mic"}/></button>}
    </div>
    {voice.message && <small role="status">{voice.message}</small>}
  </div>;
}

export function TargetPicker({targets, unassigned}:{targets:GuideTarget[]; unassigned:{id:string; name:string; code:string}[]}) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"all" | GuideTarget["type"]>("all");
  const [limit, setLimit] = useState(20);
  const matches = targets.filter(t => (tab === "all" || tab === t.type) && targetMatches(t, query));
  const needsLocation = tab === "location" ? [] : unassigned.filter(t =>
    (t.name + " " + t.code).toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="sg-stack">
    <div className="sg-heading"><span className="sg-label">Teach Steward</span>
      <h1>Where does this apply?</h1>
      <p>Choose a building, room or piece of equipment.</p>
    </div>
    <Search label="Name or equipment code" value={query} change={v => {setLimit(20); setQuery(v)}}/>
    <div className="sg-tabs">{(["all", "location", "asset"] as const).map(t =>
      <button key={t} aria-pressed={tab === t} onClick={() => {setLimit(20); setTab(t)}}>
        {t === "location" ? "Locations" : t === "asset" ? "Equipment" : "All"}</button>)}</div>
    {!!needsLocation.length && <details open={!matches.length}>
      <summary>Needs a location ({needsLocation.length})</summary>
      <p>Assign a location, then tap Teach Steward on the equipment page.</p>
      <div className="sg-list mt-3">{needsLocation.map(unit => <Link className="sg-at" key={unit.id} prefetch={false} href={"/assets/" + unit.id + "/edit"}>
        <span className="sg-symbol"><Icon name="equipment"/></span>
        <span><strong>{unit.name}</strong><small>{unit.code} · Assign location</small></span><Mark name="right"/>
      </Link>)}</div>
    </details>}
    {!matches.length && !needsLocation.length && <p role="status">No match. Try a shorter name. Equipment needs an assigned location to appear here.</p>}
    {!!matches.length && <div className="sg-list">
      {matches.slice(0, limit).map(t => <Link key={t.id} href={guideHref(t) + "&teach=1"} prefetch={false} className="sg-at">
        <span className="sg-symbol"><Icon name={t.type === "asset" ? "equipment" : "buildings"}/></span>
        <span><strong>{t.name}</strong><small>{t.context}</small></span><Mark name="right"/>
      </Link>)}
    </div>}
    {limit < matches.length && <button className="sg-secondary" onClick={() => setLimit(limit + 20)}>Show more</button>}
  </div>;
}

function GuideRows({rows}:{rows:Guide[]}) {
  return <div className="sg-list">{rows.map(g =>
    <Link className="sg-row" key={g.id} href={"/guides?guide=" + g.id} prefetch={false}>
      <span>
        <Kind kind={g.draft.kind}/>
        <strong>{g.draft.title}</strong>
        {g.draft.when && <p>{g.draft.when}</p>}
        <small>{g.target.name} · {g.target.context}</small>
        <small>{g.draft.steps.length} {g.draft.steps.length === 1 ? "step" : "steps"} · {g.state === "pending" ? (g.replaces ? "Update by " : "Submitted by ") + g.author : "Approved by " + g.reviewer}</small>
      </span><Mark name="right"/>
    </Link>)}</div>;
}

function Notebook() {
  return <svg viewBox="0 0 190 140" className="sg-notebook" aria-hidden="true">
    <ellipse cx="94" cy="125" rx="77" ry="7" fill="#092e23" opacity=".25"/>
    <g transform="translate(41 10) rotate(-14 45 52)">
      <rect width="84" height="105" rx="9" fill="#88dabc"/>
      <rect x="9" y="9" width="66" height="87" rx="5" fill="#4aa883"/>
      <path fill="none" stroke="#a2ebd0" strokeWidth="3" d="M15 17h28v40H15zM43 26h20v45H43M27 57v30h35V71"/>
    </g>
    <g transform="translate(67 19) rotate(9 43 52)">
      <rect y="4" width="86" height="103" rx="9" fill="#93cab9"/>
      <rect width="86" height="103" rx="9" fill="#fcfcf3"/>
      <rect x="23" y="-4" width="40" height="13" rx="5" fill="#f6c887"/>
      <path stroke="#265545" strokeWidth="6" strokeLinecap="round" d="M17 24H58"/>
      {[43,62,81].map(y => <g key={y} transform={"translate(18 " + y + ")"}>
        <circle r="7" fill="#cef1e1"/><path d="m-3 0 2 2 4-4" fill="none" stroke="#11755a" strokeWidth="2"/>
        <path d="M16 0h31" stroke="#78a494" strokeWidth="4" strokeLinecap="round"/>
      </g>)}
    </g>
    <path d="M154 5q2 13 12 14-10 1-12 13-1-12-12-13 11-1 12-14zM22 65q0 8 8 9-8 1-8 9-1-8-8-9 7-1 8-9" fill="#f9d699"/>
  </svg>;
}

type Props = {org:string; selected?:GuideTarget; guides:Guide[]; reviewer:boolean; reviewing:boolean};
export function GuideLibrary({org, selected, guides, reviewer, reviewing}:Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const pending = guides.filter(g => g.state === "pending");
  const empty = !guides.some(g => g.state === "approved");
  const results = searchGuides(guides, query).filter(g => filter === "All" || g.draft.kind === filter.toLowerCase());
  const home = selected ? guideHref(selected) : "/guides";
  const join = selected ? "&" : "?";
  if (reviewing) return <div className="sg-stack">
    <div className="sg-heading"><span className="sg-label">{selected?.name ?? org}</span>
      <h1>{reviewer ? "Review guides" : "My submissions"}</h1>
      <p>{pending.length ? reviewer ? "Check the steps and stopping point before publishing." : "These guides are waiting for approval." : "Nothing is waiting for review."}</p>
    </div>
    {!!pending.length && <GuideRows rows={pending}/>}
    <Link href={home} className="sg-secondary">View guides</Link>
  </div>;
  const teach = <Link href={home + join + "teach=1"} className="sg-primary"><Mark name="mic"/> Teach Steward</Link>;
  return <div className="sg-stack">
    <div className="sg-heading">
      <div className="sg-between">
        <span className="sg-label">{selected ? selected.type === "asset" ? "Equipment guides" : "Location guides" : org}</span>
        {selected && <Link href="/guides" className="sg-plain">All guides <Mark name="right"/></Link>}
      </div>
      <h1>{selected?.name ?? "Facilities guides"}</h1>
      {selected && <p>{selected.context}</p>}
    </div>
    {!!pending.length && <Link href={home + join + "review=1"} className="sg-queue"><Icon name="clock"/>
      <strong>{pending.length} awaiting review</strong>{reviewer ? "Review" : "View"} <Mark name="right"/></Link>}
    {empty ? <div className="sg-hero">
      <Notebook/>
      <h2>Teach the next person.</h2>
      <p>Talk through a routine task or a fix that works here. Once approved, your team can follow it one step at a time.</p>
      {teach}
    </div> : <>
      <Search label="Task, symptom or equipment" value={query} change={setQuery}/>
      <div className="sg-tabs">{["All", "Procedure", "Troubleshooting"].map(t =>
        <button key={t} aria-pressed={t === filter} onClick={() => setFilter(t)}>{t === "Procedure" ? "Procedures" : t}</button>)}</div>
      {results.length ? <GuideRows rows={results}/> : <p role="status">No approved guide matches. Try a shorter phrase or change the filter.</p>}
      <div className="sg-bar">{teach}</div>
    </>}
  </div>;
}
