import { formatDate } from "@/lib/dates";
import type { Lead } from "@/lib/owner-model";

type Rank = NonNullable<Lead["rank"]>;
type Result = Rank["maps"];
const channels = ["maps", "local", "organic"] as const;
const labels = { maps: "Maps", local: "Local", organic: "Organic" };
export const rankOrders = channels.map(key => labels[key] + " rank");

// Measured gaps come first. Keep unknowns and missing sites out of that group.
export function rankPriority(lead: Lead, order: string) {
  const key = channels[rankOrders.indexOf(order)];
  const result = key && lead.rank?.[key];
  if (result?.status === "outside" && result.depth) return result.depth + 1;
  return result?.status === "found" ? result.position ?? 0 : 0;
}

function display(result: Result, compact = false) {
  switch (result.status) {
    case "found": return result.position ? "#" + result.position : "Unavailable";
    case "outside": return result.depth ? (compact ? ">" : "Outside top ") + result.depth : "Unavailable";
    case "no-local": return compact ? "None shown" : "No local listings shown";
    case "unverified": return "Unverified";
    case "pending": return "Pending";
    case "unavailable": return "Unavailable";
  }
}

export function RankStrip({ rank }: { rank: Lead["rank"] }) {
  if (!rank) return <span className="od-sub">Google · Pending category check</span>;
  return (
    <span className="gl-rank-strip">
      <span>Google · “{rank.keyword}” · {rank.city}</span>
      <span className="gl-rank-values">
        {channels.map(key => (
          <span key={key} title={display(rank[key])}>
            {labels[key]} <b>{display(rank[key], true)}</b>
          </span>
        ))}
      </span>
    </span>
  );
}

export function RankDetails({ rank }: { rank: Lead["rank"] }) {
  if (!rank) return <p className="od-sub">Queued for a category check. You can set a Google search term under Private progress.</p>;
  const dates = new Set(channels.map(key => rank[key].checked).filter(Boolean));
  return (
    <div className="gl-rank-details">
      <div className="gl-rank-heading">
        <b>“{rank.keyword}” · {rank.city}, TX</b>
        {dates.size === 1 && <span>Checked {formatDate([...dates][0])}</span>}
      </div>
      <dl>
        {channels.map(key => (
          <div key={key}>
            <dt>{key === "maps" ? "Maps" : key === "local" ? "Search · local listings" : "Search · organic website"}</dt>
            <dd>
              {display(rank[key])}
              {dates.size > 1 && rank[key].checked && <small>{formatDate(rank[key].checked)}</small>}
            </dd>
          </div>
        ))}
      </dl>
      {rank.domain && <p>Website · {rank.domain}</p>}
      {rank.note && <p>{rank.note}</p>}
      <div className="od-line">
        {(["Maps", "Search"] as const).map(label => (
          <a key={label} href={label === "Maps" ? rank.mapsUrl : rank.searchUrl} target="_blank" rel="noopener noreferrer">
            {label} results
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 12 12 4M4 4h8v8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
        ))}
      </div>
      <p>Maps uses the city center. Search uses mobile results in that city. The link adds the city, so results may differ.</p>
    </div>
  );
}

export function RankFields({ lead }: { lead?: Lead }) {
  return (
    <details className="gl-fold">
      <summary>Google ranking settings</summary>
      <div className="gl-flow">
        <p className="od-sub">Leave blank for automatic matching. Use a general service term without the city or business name.</p>
        <div className="od-pair">
          <label>Search term
            <input name="rankKeyword" autoComplete="off" maxLength={60}
              placeholder={lead?.rank?.keyword || "electrician"} defaultValue={lead?.rankKeyword} />
          </label>
          <label>Business website
            <input name="rankDomain" autoComplete="off" inputMode="url" autoCapitalize="none" spellCheck={false}
              maxLength={253} placeholder={lead?.rank?.domain || "example.com"} defaultValue={lead?.rankDomain} />
          </label>
        </div>
      </div>
    </details>
  );
}
