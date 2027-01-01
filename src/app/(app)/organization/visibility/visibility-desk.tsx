"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/icon";
import { formatDate } from "@/lib/dates";
import type { VisibilityRow } from "@/lib/owner-visibility";

const views = {
  contractors: { label: "Contractors", title: "Contractors without a website" },
  businesses: { label: "All without a site", title: "Businesses without a website" },
  tracked: { label: "All tracked", title: "All tracked leads" },
};
type View = keyof typeof views;
const number = new Intl.NumberFormat("en-US");
const unique = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, "en-US"));
const days = [30, 60, 90];
const trade = (row: VisibilityRow) => row.keyword || row.service;

function reviewValue(window?: VisibilityRow["windows"][number]) {
  if (window?.count == null || window.kind === "pending") return "—";
  const n = number.format(window.count);
  if (window.kind === "minimum") return "≥" + n;
  if (window.kind === "net") return (window.count > 0 ? "+" : "") + n + " net";
  return n;
}

function Detail({ row }: { row: VisibilityRow }) {
  const dates = unique(row.windows.map(w => w.asOf));
  return (
    <div className="gv-detail">
      <div>
        <h3>Google Visibility Score</h3>
        {row.reasons.length ? <ul>{row.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
          : <p>Waiting for public ranking or review data.</p>}
        <p>{row.keyword ? <>Maps search for “{row.keyword}” in {row.city}</> : "Maps search term pending"}
          {row.rankDate && " · " + formatDate(row.rankDate)}</p>
        {row.checked && <p>Profile checked {formatDate(row.checked)}</p>}
        {dates.length === 1 && <p>Review windows through {formatDate(dates[0])}</p>}
        {dates.length > 1 && row.windows.filter(w => w.asOf).map(w => (
          <p key={w.days}>{w.days} days through {formatDate(w.asOf)}</p>
        ))}
        <div className="gv-links">
          <Link href={"/organization?lead=" + encodeURIComponent(row.id)} prefetch={false} className="od-btn od-primary">
            Open lead
          </Link>
          {row.profileUrl && <a href={row.profileUrl} target="_blank" rel="noreferrer">Google profile ↗</a>}
          {row.mapsUrl && <a href={row.mapsUrl} target="_blank" rel="noreferrer">Maps results ↗</a>}
          {row.searchUrl && <a href={row.searchUrl} target="_blank" rel="noreferrer">Search results ↗</a>}
        </div>
      </div>
      <div>
        <h3>Ranking and review history</h3>
        {row.history.length > 0 && (
          <table aria-label={"Google history for " + row.name}>
            <thead><tr><th>Date</th><th>Maps</th><th>Rating</th><th>Reviews</th></tr></thead>
            <tbody>{row.history.map(item => (
              <tr key={item.date}>
                <td>{formatDate(item.date)}</td><td>{item.maps || "—"}</td>
                <td>{item.rating?.toFixed(1) ?? "—"}</td>
                <td>{item.total == null ? "—" : number.format(item.total)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        {row.history.length < 2 && <p>Changes will appear after another comparable check.</p>}
      </div>
    </div>
  );
}

function Result({ row, position }: { row: VisibilityRow; position: number }) {
  const trend = row.change == null ? "" : row.change === 0 ? "Same" :
    (row.change > 0 ? "Up " : "Down ") + Math.abs(row.change);
  return (
    <details className="gv-result">
      <summary className="gv-line">
        <span className="gv-id">
          <span className="gv-place">{position}</span>
          <span><strong>{row.name}</strong>
            <small>{[row.city, trade(row)].filter(Boolean).join(" · ")}</small>
            <small className="gv-web">{row.web || "Site unchecked"}{row.windows[0]?.asOf && " · " + formatDate(row.windows[0].asOf)}</small>
          </span>
        </span>
        <span className="gv-score"><small>Score</small>{row.score ?? "—"}</span>
        <span className="gv-cell gv-maps">
          <small>Maps</small>{row.maps || "Pending"}
          {trend && <span className={(row.change ?? 0) > 0 ? "gv-up" : ""}>{trend}</span>}
        </span>
        <span className="gv-cell"><small>Rating</small>{row.rating?.toFixed(1) ?? "—"}</span>
        <span className="gv-cell"><small>Reviews</small>{row.total == null ? "—" : number.format(row.total)}</span>
        {days.map(day => {
          const value = row.windows.find(w => w.days === day);
          return <span key={day} className="gv-cell gv-new">
            <small>New · {day}d</small>{reviewValue(value)}
          </span>;
        })}
        <Icon name="down" className="gv-chevron size-4" />
      </summary>
      <Detail row={row} />
    </details>
  );
}

export function VisibilityDesk({ rows, pending, startView }: { rows: VisibilityRow[]; pending: number; startView: View }) {
  const [view, setView] = useState<View>(startView);
  const [city, setCity] = useState("");
  const [service, setService] = useState("");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const term = query.trim().toLowerCase();
  const filtered = rows.filter(row => (!city || row.city === city) && (!service || trade(row) === service)
    && [row.name, row.city, row.service, row.keyword].join(" ").toLowerCase().includes(term));
  const businesses = filtered.filter(row => row.eligible);
  const groups = { contractors: businesses.filter(row => row.contractor), businesses, tracked: filtered };
  const matches = groups[view];
  const limited = view !== "tracked" && !expanded;
  const visible = limited ? matches.slice(0, 10) : matches;
  const label = view === "contractors" ? "All trades" : "All services";
  const scope = rows.filter(row => view === "tracked" || (row.eligible && (view === "businesses" || row.contractor)));
  function reset() {
    setCity("");
    setService("");
    setQuery("");
    setExpanded(false);
  }
  return (
    <div className="od gv">
      <Link href="/organization" prefetch={false} className="gv-back">← Grun Leads</Link>
      <header className="od-title">
        <div>
          <div className="od-kicker"><Icon name="safety" className="size-4" /> Google visibility · Rio Grande Valley</div>
          <h1>{views[view].title}</h1>
          <p className="od-sub">The daily scan rotates through cities and trades. {pending} {pending === 1 ? "check" : "checks"} queued.</p>
        </div>
      </header>
      <div className="gl-client-types" role="group" aria-label="Lead group">
        {(Object.keys(views) as View[]).map(key => (
          <button type="button" key={key} aria-pressed={key === view} onClick={() => { setView(key); setExpanded(false); }}>
            {views[key].label}<b>{groups[key].length}</b>
          </button>
        ))}
      </div>
      <div className="gv-filters">
        <label className="od-search">
          <Icon name="search" />
          <input type="search" aria-label="Search businesses" placeholder="Search businesses or services" value={query}
            onChange={e => setQuery(e.target.value)} />
        </label>
        <select aria-label="City" value={city} onChange={e => setCity(e.target.value)}>
          <option value="">All cities</option>
          {unique([city, ...scope.map(row => row.city)]).map(name => <option key={name}>{name}</option>)}
        </select>
        <select aria-label="Trade or service" value={service} onChange={e => setService(e.target.value)}>
          <option value="">{label}</option>
          {unique([service, ...scope.map(trade)]).map(name => <option key={name}>{name}</option>)}
        </select>
        {(city || service || query) && <button type="button" className="od-btn" onClick={reset}>Clear filters</button>}
      </div>
      <div className="gv-caption">
        <h2 aria-live="polite">{limited && matches.length >= 10 ? "Top 10" : visible.length === 1 ? "1 result" : visible.length + " results"} by Google Visibility Score</h2>
        {view !== "tracked" && matches.length > 10 && (
          <button type="button" onClick={() => setExpanded(!expanded)}>{expanded ? "Show top 10" : "Show all " + matches.length}</button>
        )}
      </div>
      {view !== "tracked" && <p className="od-sub">No standalone site found. Confirm with the business before pitching.</p>}
      <p className="od-sub">Review periods overlap and end on the profile check date. ≥ means at least that many. Net includes removals. A dash means unknown.</p>
      <details className="gv-method">
        <summary>How scores and website checks work</summary>
        <p>Maps position earns up to 35 points, total reviews 25, rating 15 and recent review growth 25.
          Missing data earns no points. Scores use public signals. Profile views and website traffic are private.</p>
        <p>Maps positions vary by location and search term. Open a row to see the dates, search and score breakdown.</p>
      </details>
      {visible.length ? (
        <div className="gv-list">
          <div className="gv-line gv-head" aria-hidden="true">
            <span>Business</span><span>Score / 100</span><span>Maps</span><span>Rating</span><span>Reviews</span>
            {days.map(day => <span key={day}>New · {day}d</span>)}
          </div>
          {visible.map((row, i) => <Result key={row.id} row={row} position={i + 1} />)}
        </div>
      ) : (
        <div className="od-empty">
          {city || query || service ? "No matches. Try clearing the filters." :
            view === "tracked" ? "No active leads to track yet." : "No eligible businesses yet. See All tracked for pending checks."}
        </div>
      )}
    </div>
  );
}
