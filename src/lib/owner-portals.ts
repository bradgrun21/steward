import { createHash } from "node:crypto";
import { cities, opportunity, type Opportunity } from "./owner-model";

function markup(html: string) {
  return html.replace(/<!--[^]*?-->|<(script|style)\b[^>]*>[^]*?<\/\1\s*>/gi, "");
}

// Extract plain text only. Never follow portal-supplied links or render their markup.
function plain(s: string) {
  return s
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:nbsp|#160);/gi, " ")
    .replace(/&(?:middot|#183);/gi, "·")
    .replace(/&(?:apos|#39|#x27);/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function due(s: string) {
  const parts = s.match(/^([A-Za-z]+) (\d{1,2}), (\d{4})$/);
  if (!parts) throw new Error("Unrecognized bid date");
  const date = new Date(s + " 00:00:00 UTC");
  if (date.getUTCDate() !== Number(parts[2])) throw new Error("Invalid bid date");
  return date.toISOString().slice(0, 10);
}

export function parseEcon(html: string, today: string): Opportunity[] {
  const portal = "https://www.econgroup.us/bid-portal/";
  const page = markup(html);
  const table = [...page.matchAll(/<table\b[^>]*>([^]*?)<\/table>/gi)].find(([, body]) =>
    /Project Owner Bids due Status/i.test(plain(body)),
  )?.[1];
  if (!table) throw new Error("Missing bid table");
  const results: Opportunity[] = [];
  let recognized = false;
  for (const [, row] of table.matchAll(/<tr\b[^>]*>([^]*?)<\/tr>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([^]*?)<\/td>/gi)].map((m) => m[1]);
    if (!cells.length || /No open bids right now/i.test(plain(row))) continue;
    if (cells.length !== 4) throw new Error("Invalid bid row");
    recognized = true;
    if (!/^Open$/i.test(plain(cells[3]))) continue;
    const project = plain(cells[0].split(/<(?:ul|ol)\b/i)[0]);
    const city = cities.find((c) => new RegExp("\\b" + c + "\\s*,\\s*(TX|Texas)\\b", "i").test(project));
    if (!city) continue;
    const deadline = due(plain(cells[2]));
    if (deadline <= today) continue;
    const title = project.split(/\s+(?:RFP|RFQ|IFB|·)\s+/i)[0].slice(0, 120);
    results.push(
      opportunity.parse({
        id: "econ-" + createHash("sha256").update(project.toLowerCase()).digest("hex").slice(0, 24),
        name: "E-CON Group · " + title,
        kind: "Subcontract",
        cities: [city],
        service: "Final cleaning inquiry",
        reason: "Open construction bid. Final cleaning scope is unconfirmed. " + project.slice(0, 300),
        step: "Check the plans and addenda. Ask estimating whether final cleaning is still available and when subcontractor quotes are due. The posted date is for the project.",
        checked: today,
        deadline,
        contact: "E-CON estimating",
        email: plain(page).match(/\bestimator@econgroup\.us\b/i)?.[0] ?? "",
        draft: `Hi, can Grun Solutions quote the final clean for ${title} in ${city}? Who handles the scope and what is the subcontractor deadline?`,
        portal,
        sources: [{ label: "E-CON bid portal", href: portal }],
      }),
    );
  }
  if (!recognized && !/No open bids right now/i.test(plain(page))) throw new Error("Missing bid rows");
  return results;
}

export function parseFour(html: string, today: string): Opportunity[] {
  const portal = "https://fourpillarsdev.com/subcontractors";
  const text = plain(markup(html).replace(/<\/li\s*>/gi, "|"));
  const section = text.match(/See all (\d+) communities (.*?) Already Working With Us/i);
  if (!section) throw new Error("Missing trade packages");
  const rows = section[2]
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);
  if (rows.length !== Number(section[1])) throw new Error("Incomplete community list");
  const places = new Set<Opportunity["cities"][number]>();
  const sites = new Set<string>();
  for (const row of rows) {
    const match = row.match(/^(.+?)\s*,\s*TX\s+(.+)$/i);
    if (!match) throw new Error("Invalid community row");
    if (!/\blandscaping\b/i.test(match[2])) continue;
    const city = cities.find((c) => match[1].toLowerCase().endsWith(" " + c.toLowerCase()));
    if (!city) continue;
    places.add(city);
    sites.add(match[1].slice(0, -city.length).trim());
  }
  if (!sites.size) return [];
  return [
    opportunity.parse({
      id: "four-pillars",
      name: "Four Pillars Development",
      kind: "Subcontract",
      cities: [...places],
      service: "Landscaping",
      reason: "The developer lists landscaping for these communities. " + [...sites].join(", ").slice(0, 310),
      step: "Check active communities, then open Apply to Join Trade Bench. Confirm which phases need bids and whether maintenance is included.",
      checked: today,
      contact: "Four Pillars trade partners",
      draft:
        "Hi, Grun Solutions is interested in landscaping packages for your local communities. Which phases are open for quotes, and can we review the scope and deadlines?",
      portal,
      sources: [{ label: "Four Pillars trade packages", href: portal }],
    }),
  ];
}
