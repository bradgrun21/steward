"use client";

import { recordCapacity } from "./actions";
import Link from "next/link";
import { useMemo, useState } from "react";
import { buildMarkets, counties, industries, marketTerm, trades, type MarketRow, type MarketSlice,
  type CityMarket, capacityLabel, type Availability } from "@/lib/rgv-market";
import type { EmployerData } from "@/lib/rgv-employers";

type SavedTrade = { id: string; name: string; service: string; cities: string[]; keyword?: string;
  rankCity?: string; maps?: number; checked?: string };
type Props = { capacity?: Availability[]; initialCity: string; data: MarketSlice[]; today: string; employers: EmployerData; leads: SavedTrade[] };
const number = new Intl.NumberFormat("en-US");
const price = (v?: number | null) => v == null ? "—" : "$" + v.toFixed(2);
const delta = (v?: number | null) => v == null ? "—" : (v > 0 ? "+" : "") + v + "%";
const month = (value: string) => new Date(value + "-15T12:00Z").toLocaleDateString("en-US", { month: "short", year: "numeric" });
const source = { direct: "In city", named: "City in query", spanish: "City in query · ES" };

function download(all: CityMarket[], employers: EmployerData) {
  const rows = [["City", "County", "Local rank", "Comparison rank", "Trade", "Evidence", "Market measured", "Keyword",
    "Avg searches per month", "3-month change (%)", "USD per ad click", "Ad competition index", "Score", "Period end",
    "Checked", "County industry", "Employer worksites", "BLS period"]];
  for (const c of all) c.rows.slice(0, 10).forEach((r,i) => {
    const v = r.shown, emp = employers[c.county];
    if (!v) return;
    rows.push([c.city, c.county, r.sample ? String(i+1) : "", r.sample ? "" : String(i+1-c.measured), r.name,
      r.sample ? source[v.kind] : "Other city only", v.city, marketTerm(r.index, v.city, v.kind), String(v.volume),
      String(v.growth ?? ""), String(v.cpc ?? ""), String(v.adIndex ?? ""), String(v.score), v.end, v.checked,
      industries[r.code], String(emp?.counts[r.code] ?? ""), emp?.period ?? ""]);
  });
  const csv = rows.map(row => row.map(v => '"' + v.replaceAll('"', '""') + '"').join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  a.download = "Grun-Leads-RGV-top-10.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function History({ value }: { value: NonNullable<MarketRow["shown"]> }) {
  const series = value.series;
  const peak = Math.max(1, ...series.map(v => v ?? 0));
  const [year, m] = value.end.split("-").map(Number);
  return <div className="rg-history" aria-label="Monthly search estimates">
    {series.map((v,i) => {
      const date = new Date(Date.UTC(year,m-12+i,15)).toISOString().slice(0,7);
      return <span key={date} title={month(date) + " · " + (v ?? "Unknown")}>
        {v ?? "–"}<i style={{height: Math.round(46 * (v ?? 0)/peak) + "px"}} />{month(date).slice(0,3)}
      </span>;
    })}
  </div>;
}

function related(row: MarketRow, lead: SavedTrade) {
  const words = [lead.service, lead.keyword, lead.name].join(" ").toLowerCase();
  if (row.name.startsWith("Commercial") && !words.includes("commercial")) return false;
  const aliases: Record<string, RegExp> = {
    "Air conditioning": /\bhvac\b|air condition|\bac repair|\ba\/c\b/,
    "Electrical": /\belectric/, "Plumbing": /\bplumb/, "Lawn care": /\blawn|mowing/,
    "Fencing": /\bfenc/, "Painting": /\bpaint/, "Roofing": /\broof/, "Irrigation": /irrigation|sprinkler/,
    "Landscaping": /landscap/, "Locksmiths": /locksmith/, "Garage doors": /garage door/,
    "Pressure washing": /pressure wash|power wash/, "Flooring": /flooring/, "Pest control": /pest control|exterminat/,
  };
  return aliases[row.name]?.test(words) ?? (words.includes(row.name.toLowerCase()) || words.includes(row.en.replace(/ near me$/, "")));
}

function Detail({ row, area, employers, leads }: { row: MarketRow; area: CityMarket; employers: EmployerData; leads: SavedTrade[] }) {
  const v = row.shown, emp = employers[area.county];
  const matches = leads.filter(l => l.cities.includes(area.city) && related(row,l));
  const q = row.en.replace(/ near me$/, "") + " " + area.city + " TX";
  return <div className="rg-detail">
    <div>
      {v && <>
        <strong>{marketTerm(row.index, v.city, v.kind)}</strong>
        <p>{row.sample ? source[v.kind] : "Comparison only"} · {v.city} · 12 months through {month(v.end)}</p>
        <History value={v} />
        <p>Ad click {price(v.cpc)} · 3-month change {delta(v.growth)}</p>
        <p>Advertiser competition {v.adIndex === null ? "unreported" : v.adIndex + "/100"} · Checked {v.checked}</p>
      </>}
      {row.evidence.filter(x => x !== v).map(x => <p key={x.kind}>
        {x.old ? "Older observation · " : ""}{marketTerm(row.index, x.city, x.kind)} · {x.volume}/mo through {month(x.end)}
      </p>)}
      {!row.sample && <p>Insufficient recent search data for {area.city}. No local rank assigned.</p>}
    </div>
    <div>
      <strong>{area.county} County · {industries[row.code]}</strong>
      <p>{emp?.counts[row.code] == null ? "No published count available here." :
        <><a href={emp.url}>{emp.counts[row.code]} employer worksites</a> · BLS {emp.period}</>} This industry can include other services.</p>
      <p>Ask providers whether they take new accounts in {area.city} and how soon they can send a crew.</p>
      <div className="rg-links">
        <a href={"https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(q)} target="_blank" rel="noreferrer">Find providers ↗</a>
        <a href={"https://www.google.com/search?q=" + encodeURIComponent(q)} target="_blank" rel="noreferrer">Google results ↗</a>
      </div>
      {matches.length > 0 && <div className="rg-matches">Related leads in {area.city}
        {matches.map(l => <Link key={l.id} prefetch={false} href={"/organization?lead=" + encodeURIComponent(l.id)}>
          {l.name}{l.rankCity === area.city && l.maps ? " · Maps #" + l.maps + " for “" + l.keyword + "” · " + l.checked : ""}
        </Link>)}
      </div>}
    </div>
  </div>;
}

function Check({ city, index, prior }: { city: string; index: number; prior?: Availability }) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  return <details className="rg-check">
    <summary>{prior ? "Update availability · last checked " + prior.checked : "Record provider availability"}</summary>
    <p>Enter the latest group of distinct providers you spoke with. Exclude unanswered calls. Use 0 days for same-day service.</p>
    <form onSubmit={async e => {
      e.preventDefault();
      if (busy) return;
      const form = new FormData(e.currentTarget);
      setBusy(true);
      try { setStatus((await recordCapacity(form)) || "Saved privately."); }
      catch { setStatus("Unable to save. Check your connection."); }
      finally { setBusy(false); }
    }}>
      <input type="hidden" name="city" value={city} />
      <input type="hidden" name="index" value={index} />
      <input type="hidden" name="revision" value={prior?.revision ?? 0} />
      <label>Target days<input name="days" required type="number" min={0} max={365} defaultValue={prior?.days} /></label>
      <label>Reached<input name="reached" required type="number" min={1} max={500} defaultValue={prior?.reached} /></label>
      <label>Available<input name="available" required type="number" min={0} max={500} defaultValue={prior?.available} /></label>
      <button className="od-btn" disabled={busy}>{busy ? "Saving…" : "Save check"}</button>
    </form>
    <p role="status">{status}</p>
  </details>;
}

function Method() {
  return <details className="rg-method">
    <summary>How the rankings work</summary>
    <p>HYPD estimates Google searches for one phrase per trade. “In city” uses the searcher's location.
      “City in query” uses searches across Texas that name the city. English and Spanish estimates, when available, are separate.
      We prioritize in-city data, then the larger city-name estimate. We never add overlapping volumes.</p>
    <p>Scores give up to 58 points for monthly searches on a log scale (1,000 reaches the cap), 12 for months with activity,
      15 for click cost ($40 cap) and 15 for recent growth (−50% to +50%). Missing click costs and trends receive half credit.
      Growth compares the latest three months with the previous three when the earlier period has at least 60 searches.
      Ties go to higher monthly volume, then the sum of the 12 months, then alphabetical order.</p>
    <p>Each city's own estimates come first. If there are fewer than ten, a separate list shows trades to check using a regional comparison city.
      Estimates older than about four months drop out of the rankings. A dash means insufficient data. Small estimates are rounded.</p>
    <p>Ad competition measures advertisers. County employer counts come from the <a href="https://www.bls.gov/cew/" target="_blank" rel="noreferrer">BLS QCEW</a>
      {" "}and may omit self-employed operators. Neither measures crew availability. The availability check flags a possible gap when at least three providers reply and none can meet your target. After 30 days it asks for a recheck.</p>
  </details>;
}

export function MarketDesk({ initialCity, data, today, employers, leads, capacity = [] }: Props) {
  const all = useMemo(() => buildMarkets(data, today), [data, today]);
  const [city, setCity] = useState(initialCity);
  const [expanded, setExpanded] = useState(false);
  const [compare, setCompare] = useState(false);
  const [query, setQuery] = useState("");
  const [trade, setTrade] = useState(-2);
  const area = all.find(c => c.city === city) ?? all[0];
  const end = data.map(s => s.end).sort().at(-1);
  const available = all.filter(c => c.measured >= 10).length;
  function choose(name: string) {
    setCity(name);
    setCompare(false);
    setQuery("");
    setExpanded(false);
    window.history.replaceState(null, "", "?city=" + encodeURIComponent(name));
    window.scrollTo({ top: 0 });
  }
  const search = query.trim().toLowerCase();
  const visible = search ? area.rows.filter(t => (t.name + " " + t.en + " " + t.es).toLowerCase().includes(search))
    : area.rows.slice(0, expanded ? trades.length : 10);
  const comparisons = all.map(c => ({ area: c, top: trade < 0 ? c.rows.find(r => r.sample) : c.rows.find(r => r.index === trade && r.sample) }));
  if (trade >= 0) comparisons.sort((a,b) => (b.top?.sample?.score ?? -1) - (a.top?.sample?.score ?? -1));
  return <div className="od rg-market">
    <div className="rg-caption">
      <Link href="/organization" className="rg-back">← Grun Leads</Link>
      <Link href={"/organization/rank-rent?city=" + encodeURIComponent(city)} prefetch={false}>Rank &amp; Rent →</Link>
    </div>
    <header className="od-title">
      <div><h1>Market intelligence</h1>
        <p>{all.length} cities · {trades.length} trades {end && "· Latest data through " + month(end)}</p></div>
      {!!data.length && <button className="od-btn" onClick={() => download(all, employers)}>Export top 10 by city ↓</button>}
    </header>
    <div className="rg-toolbar">
      <div className="rg-switch">
        <button aria-pressed={!compare} onClick={() => setCompare(false)}>By city</button>
        <button aria-pressed={compare} onClick={() => setCompare(true)}>Compare cities</button>
      </div>
      {compare ? <label>Trade<select value={trade} onChange={e => setTrade(Number(e.target.value))}>
        <option value={-2}>Top 10 per city</option>
        <option value={-1}>Leading trade per city</option>
        {trades.map((t,i) => <option key={t.name} value={i}>{t.name}</option>)}
      </select></label> : <>
        <label>City<select value={area.city} onChange={e => choose(e.target.value)}>
          {Object.entries(counties).map(([county,names]) => <optgroup key={county} label={county + " County"}>
            {names.map(name => <option key={name}>{name}</option>)}
          </optgroup>)}
        </select></label>
        <label>Find a trade<input type="search" value={query} placeholder="Search all 50" onChange={e => setQuery(e.target.value)} /></label>
      </>}
    </div>
    {!end ? <p className="rg-note" role="status">The first market report is pending. Rankings will appear after a verified import.</p>
    : compare ? <section>
      <h2>Across the Valley</h2>
      <p>{available} cities have at least 10 measured trades. Only city-specific results appear here. Select a city to review its list.</p>
      {trade === -2 ? Object.keys(counties).map(name => <div key={name}>
        <h3>{name} County</h3>
        <div className="rg-sheet">
          {all.filter(c => c.county === name).map(c => <button className="rg-ten" key={c.city} onClick={() => choose(c.city)}>
            <strong>{c.city}</strong>
            <span>{c.measured ? c.rows.filter(r => r.sample).slice(0,10).map((r,i) =>
              <span key={r.index}><small>{i+1}</small> {r.name}</span>) : "No local estimate"}</span>
          </button>)}
        </div>
      </div>) : <div className="rg-sheet">
        <div className="rg-cross rg-head"><span>City</span><span>{trade < 0 ? "Leading trade" : "Evidence"}</span><span>Searches/mo</span><span>Score</span></div>
        {comparisons.map(({area: c, top: t}) => <button key={c.city} className="rg-cross" onClick={() => choose(c.city)}>
          <strong>{c.city}</strong><span>{t?.sample ? (trade < 0 ? t.name : source[t.sample.kind]) : "No estimate"}</span>
          <span>{t?.sample ? number.format(t.sample.volume) : "—"}</span><b>{t?.sample?.score ?? "—"}</b>
        </button>)}
      </div>}
    </section> : <section key={city}>
      <div className="rg-caption">
        <h2>{area.city} <span>· {area.county} County</span></h2>
        <p>{area.measured} of 50 trades with a local estimate {area.checked && "· Checked " + area.checked}</p>
      </div>
      <p>Ranked by search volume, consistency, recent growth and ad cost. Open a trade to check provider availability.</p>
      {area.measured < 10 && <p className="rg-note">
        {area.scanned ? "Local data is limited." : "City scan pending."} {area.reference && "The comparison below uses " + area.reference + " searches to suggest trades worth checking. Those figures do not measure demand in " + area.city + "."}
      </p>}
      {!visible.length && <p className="rg-note">No trades match. Try another search.</p>}
      {(["local","comparison","missing"] as const).map(group => {
        const rows = visible.filter(r => (r.sample ? "local" : r.shown ? "comparison" : "missing") === group);
        if (!rows.length) return null;
        return <div key={group}>
          <h3>{group === "local" ? (area.measured >= 10 && !search && !expanded ? "Top 10 opportunities" : "Local opportunities")
            : group === "comparison" ? "For comparison · " + area.reference : "No recent estimate"}</h3>
          <div className="rg-sheet">
            <div className="rg-cols rg-head"><span>#</span><span>Trade</span><span>Searches/mo</span><span>3 mo.</span><span>Ad click</span><span>Score</span><span /></div>
            {rows.map(r => {
              const v = r.shown;
              const check = capacity.find(s => s.city === city && s.index === r.index);
              return <details className="rg-row" key={r.index}>
                <summary className="rg-cols">
                  <span>{r.sample ? area.rows.indexOf(r) + 1 : "–"}</span>
                  <span><strong>{r.name}</strong><small>{r.sample ? source[r.sample.kind] : v ? v.city + " only" : "Unreported"}</small>{check && <small>{capacityLabel(check, today)}</small>}</span>
                  <b>{v ? number.format(v.volume) : "—"}</b>
                  <span className={v?.growth && v.growth > 0 ? "rg-up" : ""}>{delta(v?.growth)}</span>
                  <span>{price(v?.cpc)}</span>
                  <span className="rg-score">{v?.score ?? "—"}<i><i style={{width: (v?.score ?? 0)+"%"}} /></i></span>
                  <span aria-hidden="true">⌄</span>
                </summary>
                <Detail row={r} area={area} employers={employers} leads={leads} />
                <Check city={city} index={r.index} prior={check} />
              </details>;
            })}
          </div>
        </div>;
      })}
      {!search && <button className="od-btn rg-more" onClick={() => setExpanded(!expanded)}>
        {expanded ? "Show top 10" : "Show all 50 trades"}
      </button>}
    </section>}
    <Method />
  </div>;
}
