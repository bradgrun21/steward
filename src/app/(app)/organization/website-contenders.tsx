import { useState } from "react";
import { formatDate } from "@/lib/dates";
import { decisionFor } from "@/lib/owner-model";
import { assess, facts } from "@/lib/owner-fit";
import { websiteQuestion, type WebsiteEntry, type WebsiteGroup } from "@/lib/owner-contenders";
import { leadGoogleLinks } from "@/lib/owner-google";
import { GoogleLinks } from "./google-links";
import { RankStrip } from "./google-rank";

const groups: WebsiteGroup[] = ["Ranked", "Verify first", "Other vendors"];
const hint = {
  Ranked: "Contractors due for a call, highest Web score first. A higher score means more evidence of an opportunity. Unknowns earn zero.",
  "Verify first": "The website is unchecked, missing from a search or conflicts with a saved domain. Confirm the right link before pitching.",
  "Other vendors": "These vendors have a site and no qualifying website issue on file. Check their current process before suggesting a change.",
};

function WebsiteRow({ entry, position, city, open }: {
  entry: WebsiteEntry; position: number; city: string; open: (id: string) => void;
}) {
  const { lead, group, label, score } = entry;
  const f = facts(lead);
  const who = lead.person || (!lead.researched && decisionFor(lead)?.person);
  const factors = assess(lead).webFactors;
  const ranked = group === "Ranked";
  const question = websiteQuestion(entry);
  return (
    <article className="wc-item">
      <div className="wc-heading">
        <div>
          <span className="od-type">{lead.cities.join(", ")} · {lead.service}</span>
          <h3><button type="button" onClick={() => open(lead.id)}>
            {ranked && <span>#{position} </span>}{lead.name}
          </button></h3>
        </div>
        <b className="wc-points">Web {score}/100</b>
      </div>
      <p className="wc-info">
        <b>{label}</b>
        {f.rating != null && " · " + f.rating.toFixed(1) + " ★"}
        {f.reviews != null && " · " + f.reviews + " reviews"}
        {" · "}{lead.phone}{who && " · Ask for " + who}
      </p>
      {!lead.findings && <p>{lead.reason}</p>}
      <RankStrip rank={lead.rank} />
      <p className="wc-question"><b>Ask</b> “{question}”</p>
      <div className="wc-actions">
        <button type="button" className="od-btn" onClick={() => open(lead.id)}>Open lead</button>
        <GoogleLinks name={lead.name} links={leadGoogleLinks(lead, city)} />
      </div>
      <details>
        <summary>Verify sources and score{" · Lead checked " + formatDate(lead.checked)}</summary>
        <div className="gl-google">
          {lead.sources.map(s => <a key={s.href} href={s.href} target="_blank" rel="noopener noreferrer">{s.label} ↗</a>)}
        </div>
        {lead.rank?.maps.checked && <p className="od-sub">Google check · {formatDate(lead.rank.maps.checked)}</p>}
        <dl className="wc-breakdown">{factors.map(f => <div key={f.label}>
          <dt>{f.label} <b>{f.points}/{f.max}</b></dt><dd>{f.reason}</dd>
        </div>)}</dl>
        <p className="od-sub">To correct the website status, open the lead and choose Private progress → Update scoring details.</p>
      </details>
    </article>
  );
}

export function WebsiteContenders({ entries, open }: {
  entries: WebsiteEntry[]; open: (id: string) => void;
}) {
  const [group, choose] = useState<WebsiteGroup>("Ranked");
  const [city, setCity] = useState("");
  const [query, search] = useState("");
  const cities = [...new Set(entries.flatMap(e => e.lead.cities))].sort();
  const matches = entries.filter(({ lead }) => (!city || lead.cities.some(c => c === city)) &&
    [lead.name, lead.service, ...lead.cities, lead.phone, lead.person, !lead.researched && decisionFor(lead)?.person, lead.rank?.keyword]
      .join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const filtered = matches.filter(e => e.group === group);
  return (
    <section className="wc-list" aria-label="Website contenders">
      <div className="od-filters">
        <label className="od-search">
          <input type="search" aria-label="Search website contenders" placeholder="Search by vendor or trade"
            value={query} onChange={e => search(e.target.value)} />
        </label>
        <select aria-label="Contender city" value={city} onChange={e => setCity(e.target.value)}>
          <option value="">All cities</option>
          {cities.map(c => <option key={c}>{c}</option>)}
        </select>
        {(city || query) && <button type="button" className="od-btn" onClick={() => { search(""); setCity(""); }}>Clear filters</button>}
      </div>
      <div className="gl-client-types" role="group" aria-label="Website status">
        {groups.map(g => <button key={g} type="button" aria-pressed={g === group} onClick={() => choose(g)}>
          {g}<b>{matches.filter(e => e.group === g).length}</b>
        </button>)}
      </div>
      <p className="gl-hint" aria-live="polite">{hint[group]}</p>
      <div className="od-list">
        {filtered.map((entry, i) => <WebsiteRow key={entry.lead.id} entry={entry} position={i + 1}
          city={city} open={open} />)}
        {!filtered.length && <div className="od-empty">No matching vendors in this group. Check the other groups or change the filters.</div>}
      </div>
    </section>
  );
}
