"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { census, counties, coverage, currentKeyword, domainFor, evidenceNames, nextStep, places,
  rentEstimate, stages, trades, weights, type Opportunity } from "@/lib/rent-finder";
import { linkTo, modes, path, sorts, type Filters } from "@/lib/rent-view";
import { importResearch, saveReview } from "./actions";

const number = (n: number) => n.toLocaleString("en-US");
const usd = (n: number) => n.toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0});
const groups = [...new Set(trades.map(t=>t.group))].sort();
const services = trades.map(t=>t.name).sort();
const external = {target:"_blank",rel:"noreferrer"};
type Source = {period:string;url:string};
type Props = {
  filters: Filters; page: number; offset: number; rows: Opportunity[]; count: number;
  sources: Record<string,Source>; today: string; day?: string; invalid: boolean;
  totals: {all:number;both:number;volume:number;web:number;saved:number};
};

function Financials() {
  const [values,set] = useState(["5","20","1500","500"]);
  const fields = ["Qualified leads / mo","Win rate (%)","Profit per win ($)","Monthly rent ($)"];
  const max = [10000,100,10000000,1000000];
  const valid = values.every((v,i)=>v!=="" && Number(v)>=0 && Number(v)<=max[i] && Number.isFinite(Number(v)));
  const example = rentEstimate(+values[0],+values[1],+values[2],+values[3]);
  return <div className="rr-econ">
    <h3>What could a contractor pay?</h3>
    <p>Edit the example using the contractor’s margins. These figures are assumptions.</p>
    <div className="rr-numbers">{fields.map((name,i)=><label key={name}>{name}
      <input type="number" min={0} max={max[i]} step="any" value={values[i]} onChange={e=>
        set(values.map((v,j)=>j===i ? e.target.value : v))}/></label>)}</div>
    <output>{valid ? <>Expected monthly gross profit <b>{usd(example.value)}</b> · after rent <b>{usd(example.net)}</b>
      <br/>For $3 in gross profit per $1 of rent, aim for <b>{usd(example.target)}/mo</b> or less.</>
      : "Enter positive amounts or zero and a win rate up to 100%."}</output>
  </div>;
}

function Notes({r}:{r:Opportunity}) {
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [version,setVersion] = useState(r.review?.revision ?? 0);
  async function save(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    setBusy(true);
    try {
      const error = await saveReview(data);
      if (!error) setVersion(v=>v+1);
      setMessage(error || "Saved to Grun Leads.");
    } catch { setMessage("Couldn’t save. Check your connection and retry."); }
    finally { setBusy(false); }
  }
  return <form className="rr-review" onSubmit={save}>
    <input type="hidden" name="city" value={r.city}/><input type="hidden" name="service" value={r.trade.name}/>
    <input type="hidden" name="revision" value={version}/>
    <h3>Track this opportunity</h3>
    <div className="rr-numbers">
      <label>Stage<select name="stage" defaultValue={r.review?.stage ?? "Explore"}>{stages.map(s=><option key={s}>{s}</option>)}</select></label>
      <label>Partner interest<select name="buyer" defaultValue={r.confirmed}>
        {["Unknown","Interested","Confirmed","Declined"].map(s=><option key={s}>{s}</option>)}</select></label>
    </div>
    <label>Private notes<textarea rows={2} name="note" maxLength={500} defaultValue={r.review?.note}
      placeholder="Partner, minimum job, price or follow-up…"/></label>
    {r.review && <small>Last saved {r.review.checked} · {r.review.buyer}{r.review.buyer !== r.confirmed && " · recheck interest"}</small>}
    <div className="rr-inline"><button disabled={busy} className="od-btn od-primary">{busy ? "Saving…" : "Save review"}</button>
      <span aria-live="polite">{message}</span></div>
  </form>;
}

function Evidence({r,today,source}:{r:Opportunity;today:string;source?:Source}) {
  const name = r.trade.name, domain = domainFor(r.city,name);
  const q = r.trade.en.replace(/ near me$/,"") + " " + r.city + " TX";
  const es = r.trade.es.replace(/ cerca de m[ií]$/,"") + " " + r.city + " TX";
  const search = "https://www.google.com/search?q=";
  const pop = census[r.city];
  return <div className="rr-detail">
    <div>
      <h3>Why it scored {r.score} / 100</h3>
      {Object.entries(weights).map(([key,max])=>{
        const pts = r.parts[key as keyof typeof weights];
        const missing = (key==="Demand" && !r.demand) || (key==="Organic opening" && !r.fresh)
          || (key==="Provider supply" && !r.hasSupply) || (key==="Rental partner" && !r.buyers.length && r.confirmed==="Unknown");
        return <div className="rr-scale" key={key}><span>{key}</span><i><i style={{width:(pts/max*100)+"%"}}/></i>
          <span>{missing ? "—" : pts} / {max}</span></div>;
      })}
      <h3>Search demand</h3>
      {!r.observations.length && <p>No volume observation yet for this service in {r.city}.</p>}
      {r.observations.map(k=><div className="rr-source" key={k.kind}>
        <b>{number(k.volume)} / month</b> · {evidenceNames[k.kind]}
        {k.cpc != null && " · $" + k.cpc.toFixed(2) + " CPC"}
        <small>{k.term} · through {k.end} · checked {k.checked}
          {!currentKeyword(k,today) ? " · expired" : k.kind===r.demand?.kind ? " · scored" : " · context only"}</small>
      </div>)}
      <div className="rr-inline"><a {...external} href={search+encodeURIComponent(q)}>Search in English ↗</a>
        <a {...external} href={search+encodeURIComponent(es)}>Buscar en español ↗</a></div>
      <h3>Who appears in search?</h3>
      {r.sample ? <>
        <p>{r.sample.query} · {r.sample.checked}{!r.fresh && " · expired"}</p>
        {r.sample.results.map(x=><div className="rr-source" key={x.url}><a {...external} href={x.url}>{x.title} ↗</a>
          <small>{x.kind==="local" ? "Provider serving the area" : x.kind==="directory" ? "Directory or social" : "Other result"}</small></div>)}
      </> : <p>Web results haven’t been sampled yet. Competition is unknown.</p>}
      <Link prefetch={false} href={linkTo({}, {service:name})}>Compare {name.toLowerCase()} across all cities →</Link>
      <h3>Local context</h3>
      <p>{pop ? <a {...external} href={pop.url}>{number(pop.people)} residents · 2020 Census ↗</a> : "No 2020 population figure."}</p>
      <p>{source && r.worksites != null ? <><a {...external} href={source.url}>{number(r.worksites)} worksites · {r.county} County ↗</a>
        <br/>BLS {source.period} · NAICS {r.trade.code}. The industry can include other trades.</> : "Comparable county worksite data is unavailable."}</p>
    </div>
    <div>
      <h3>Potential rental partners</h3>
      {r.buyers.length ? r.buyers.map(b=><div className="rr-source" key={b.id}>
        <Link href={"/organization?lead="+encodeURIComponent(b.id)} prefetch={false}>{b.name} →</Link>
        <small>{b.service}</small></div>) : <p>No matching contractor in Grun Leads.</p>}
      <p>Check service coverage, capacity and price before offering exclusivity.</p>
      <a {...external} href={"https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(q)}>Find providers on Maps ↗</a>
      <h3>Domain idea</h3>
      <p><a {...external} href={"https://lookup.icann.org/en/lookup?name="+domain}>{domain} ↗</a>
        <br/>Check registration before buying. Availability is unverified.</p>
      <Financials/>
      <Notes r={r} key={r.key}/>
    </div>
  </div>;
}

function Import() {
  const [notice,setNotice] = useState("");
  const [busy,setBusy] = useState(false);
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    setBusy(true);
    try {
      const result = await importResearch(new FormData(form));
      setNotice(result);
      if (result.startsWith("Checked")) form.reset();
    } catch { setNotice("Couldn’t finish the import. Check your connection and retry."); }
    finally { setBusy(false); }
  }
  return <details className="rr-method">
    <summary>Import private research</summary>
    <p>Select one snapshot or several keyword and web research lists together. Newer observations update matching records. Your reviews stay private.</p>
    <form className="rr-inline" onSubmit={submit}>
      <label>Research files<input name="research" type="file" multiple accept=".txt,.json" required/></label>
      <button className="od-btn" disabled={busy}>{busy ? "Checking…" : "Import research"}</button>
    </form>
    <p role="status">{notice}</p>
  </details>;
}

function Methods() {
  return <details className="rr-method"><summary>How scoring and updates work</summary>
    <p>The first sort puts current demand plus a web sample first, then demand only, web only and unmeasured pairs.
      Within each group, higher scores come first. A dash means no points because evidence is missing.</p>
    <p><b>Demand · 20</b> HYPD keyword estimates use a logarithmic scale up to 250 monthly searches.
      In-city English takes priority, then Texas searches naming the city in English or Spanish (80%),
      nationwide city-name searches (70%), then related three-term city baskets (55%). Baskets may overlap.
      We use one source per pair. Reports expire 125 days after the start of the final month.</p>
    <p><b>Organic opening · 25</b> In a sample of 3–5 distinct web domains, directory or social results
      earn full weight, other nonlocal or unclear results half, and area providers zero. Public results can vary from Google rankings. <b>Supply · 10</b> The share of comparable Valley counties with higher
      employer density per resident, using BLS industry counts and 2020 Census populations. Requires two peers.
      These counts don’t measure open schedules.</p>
    <p><b>Job potential · 20, intent · 10, recurrence · 5</b> These are service estimates rated 1–5.
      <b> Partner · 10</b> A possible Grun Leads match earns 2, recorded interest 6, confirmation 10, a decline 0.
      Web samples and partner checks expire after 90 days.</p>
    <p>Steward recalculates daily and on open. Keyword and web checks rotate in batches. A new score calculation
      doesn’t mean new search data. Open a row for its source dates. Private reviews survive updates.</p>
  </details>;
}

export function Finder({filters:f,page,offset,rows,count,sources,today,day,invalid,totals}:Props) {
  const router = useRouter();
  const [pending,start] = useTransition();
  const [opened,open] = useState("");
  const formKey = JSON.stringify(f);
  function apply(form:HTMLFormElement) {
    const values = Object.fromEntries(new FormData(form)) as Filters;
    open("");
    start(()=>router.push(linkTo({},values),{scroll:false}));
  }
  const stats = [
    ["All pairs",totals.all,"All stages"],["Has demand",totals.volume,"Has demand"],["Web samples",totals.web,"Web sample"],
    ["Demand + web",totals.both,"Demand + web"],["Shortlist",totals.saved,"Shortlist"],
  ] as const;
  return <div className="od rr">
    <div className="rr-between"><Link href="/organization" prefetch={false}>← Grun Leads</Link>
      <Link href={"/organization/markets"+(f.city && places.includes(f.city) ? "?city="+encodeURIComponent(f.city) : "")} prefetch={false}>Market intelligence →</Link></div>
    <header className="rr-between"><div><h1>Rank &amp; Rent</h1>
      <p>{trades.length} services across {places.length} RGV cities · {day ? "Last scan "+day+" CT" : "First scan pending"}</p>
      {totals.both ? <p>Start with <Link prefetch={false} href={linkTo({}, {show:"Demand + web"})}>Demand + web</Link> to see where both sources are available.</p> : <p>Web and demand evidence have yet to overlap. Open a row to check its sources.</p>}</div>
      <a className="od-btn" href={linkTo(f,{},true)}>Export results ↓</a></header>
    {invalid && <p role="alert">The latest batch failed validation. Prior observations are still available.</p>}
    <div className="rr-stats" aria-label="Valley totals">{stats.map(([label,n,show])=><Link href={linkTo({},{show})}
      key={label} prefetch={false} aria-current={(f.show||"All stages")===show && !f.city && !f.service && !f.group && !f.q ? "page":undefined}>
      <span>{label}</span><strong>{number(n)}</strong></Link>)}</div>
    <Methods/>
    <Import/>
    <form key={formKey} action={path} className="rr-tools" onSubmit={e=>{e.preventDefault();apply(e.currentTarget);}}
      onChange={e=>{if (e.target instanceof HTMLSelectElement) apply(e.currentTarget);}}>
      <label>City or county<select name="city" defaultValue={f.city||""}><option value="">Entire Valley</option>
        {Object.entries(counties).map(([c,cities])=><optgroup label={c+" County"} key={c}><option>{c} County</option>
          {cities.map(city=><option key={city}>{city}</option>)}</optgroup>)}</select></label>
      <label>Sector<select name="group" defaultValue={f.group||""}><option value="">All sectors</option>
        {groups.map(g=><option key={g}>{g}</option>)}</select></label>
      <label>Compare a service<select name="service" defaultValue={f.service||""}><option value="">All services</option>
        {services.map(s=><option key={s}>{s}</option>)}</select></label>
      <label>Show<select name="show" defaultValue={f.show||""}><option value="">Active opportunities</option>
        {[...modes,"All stages"].map(s=><option key={s}>{s}</option>)}</select></label>
      <label className="rr-query">Find a service or city<input name="q" type="search" defaultValue={f.q||""}
        placeholder="Try crane rental or limpieza" maxLength={100}/></label>
      <label>Sort by<select name="sort" defaultValue={f.sort||sorts[0]}>{sorts.map(s=><option key={s}>{s}</option>)}</select></label>
      <div className="rr-inline"><button className="od-btn od-primary" disabled={pending}>Search</button>
        <Link href={path} prefetch={false}>Reset</Link></div>
    </form>
    <div className="rr-between rr-count"><h2>{f.service || f.city || "Opportunities"}</h2>
      <p aria-live="polite">{pending ? "Updating…" : count ? number(offset+1)+"–"+number(offset+rows.length)+" of "+number(count) : "No matches"}</p></div>
    {!rows.length ? <p>Try a broader service or area. <Link href={path}>Clear filters</Link></p> :
    <div className="rr-list" aria-busy={pending}>
      <div className="rr-line rr-head"><span>Service / city</span><span>Score</span><span>Searches/mo</span>
        <span>Local results</span><span>Partners</span><span>Next step</span><span/></div>
      {rows.map(r=>{
        const expanded = opened===r.key;
        return <div className="rr-item" key={r.key}>
          <button className="rr-line" aria-expanded={expanded} onClick={()=>{open(expanded?"":r.key);}}>
            <span className="rr-name"><b>{r.trade.name}</b><small>{r.city} · {r.county} Co.
              {r.review && r.review.stage!=="Explore" && " · "+r.review.stage}</small></span>
            <span className="rr-points"><b>{r.score}</b><small>/100</small></span>
            <span className="rr-demand">{r.demand ? <>{number(r.demand.volume)}<span className="rr-unit">/mo</span></> : "—"}<small>{r.demand ? evidenceNames[r.demand.kind] : "No estimate"}</small></span>
            <span className="rr-local">{r.fresh ? r.local+" of "+r.fresh.results.length : "—"}<small>{r.fresh ? "Area providers" : "No sample"}</small></span>
            <span className="rr-matches">{r.buyers.length || "—"}</span>
            <span className="rr-next"><b>{nextStep(r)}</b><small>{coverage[r.evidence]}</small></span>
            <span className="rr-caret" aria-hidden="true">{expanded?"−":"+"}</span>
          </button>
          {expanded && <Evidence r={r} today={today} source={sources[r.county]}/>}
        </div>;
      })}
    </div>}
    <footer className="rr-between">
      {page>1 ? <Link className="od-btn" href={linkTo(f,{page:String(page-1)})} prefetch={false}>← Previous</Link>:<span/>}
      {count>0 && <p>Page {page} of {number(Math.ceil(count/20))}</p>}
      {offset+rows.length<count ? <Link className="od-btn" href={linkTo(f,{page:String(page+1)})} prefetch={false}>Next →</Link>:<span/>}
    </footer>
  </div>;
}
