// Input is a JSON array of completed HYPD page results (no chat or contact
// data). Emit just the private Render delivery envelope. No external calls.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const defaultCatalog = () => JSON.parse(readFileSync(new URL("../src/lib/rgv-catalog.json", import.meta.url), "utf8"));

export function prepare(pages, checked, catalog = defaultCatalog()) {
  const cities = Object.values(catalog.counties).flat();
  const key = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  const lookup = new Map();
  for (const city of cities) {
    for (const [index, t] of catalog.trades.entries()) {
      for (const kind of ["named", "spanish"]) {
        const word = (kind === "named" ? t.en : t.es).replace(/ (near me|cerca de mi)$/, "");
        lookup.set(kind + key(word + " " + city + " tx"), [city, index]);
      }
      lookup.set("direct" + key(t.en), [null, index]);
    }
  }
  const groups = new Map();
  const ends = new Set();
  for (const page of pages) {
    const { searched: s, keywords } = page.result ?? page;
    if (!s || s.country !== "United States" || s.region !== "Texas" || s.currency !== "USD"
      || !["English", "Spanish"].includes(s.language) || !keywords?.length) throw Error("Unexpected market");
    const kind = s.city ? "direct" : s.language === "Spanish" ? "spanish" : "named";
    if (s.city && (!cities.includes(s.city) || s.language !== "English")) throw Error("Unexpected city");
    for (const r of keywords) {
      const match = lookup.get(kind + key(r.keyword));
      if (!match) throw Error("Unexpected term: " + r.keyword);
      const [place, index] = match;
      const city = s.city || place;
      const id = kind + city;
      if (!groups.has(id)) groups.set(id, { city, kind, seen: new Set(), points: [] });
      const group = groups.get(id);
      if (group.seen.has(index)) throw Error("Duplicate keyword: " + r.keyword);
      group.seen.add(index);
      if (!("search_volume" in r)) throw Error("Missing metric");
      if (r.search_volume === null || r.search_volume === 0) continue;
      const validCount = x => Number.isInteger(x) && x >= 0 && x <= 100000000;
      if (r.cpc != null && (!Number.isFinite(r.cpc) || !validCount(Math.round(r.cpc * 100)))) throw Error("Invalid click cost");
      if (r.competition_index != null && (!validCount(r.competition_index) || r.competition_index > 100)) throw Error("Invalid ad index");
      if (!Number.isInteger(r.search_volume) || r.search_volume < 0) throw Error("Invalid volume");
      const months = Object.keys(r.monthly_searches ?? {}).sort();
      const consecutive = (m, i) => /^20\d\d-(0[1-9]|1[0-2])$/.test(m) &&
        (!i || Date.parse(m + "-01") - Date.parse(months[i-1] + "-01") <= 31 * 86400000);
      if (months.length !== 12 || !months.every(consecutive) || months.some(m => r.monthly_searches[m] !== null && !validCount(r.monthly_searches[m])))
        throw Error("Incomplete reporting window");
      ends.add(months.at(-1));
      group.points.push([index, r.search_volume, r.cpc == null ? null : Math.round(r.cpc * 100),
        r.competition_index ?? null, ...months.map(m => r.monthly_searches[m])]);
    }
  }
  const [end] = ends;
  if (ends.size !== 1 || !/^20\d\d-\d\d-\d\d$/.test(checked) || end >= checked.slice(0, 7)) throw Error("Check reporting period");
  const slices = Array.from(groups.values(), ({ city, kind, seen, points }) => {
    if (seen.size !== 50) throw Error("Missing terms for " + city);
    return { city, kind, checked, end, points: points.sort((a,b) => a[0] - b[0]) };
  });
  for (const kind of ["named", "spanish"]) {
    const scoped = slices.filter(s => s.kind === kind);
    // A complete 16-city group can be delivered even if a different group
    // has timed out. The server retains observations for omitted groups.
    for (let i = 0; i < cities.length; i += 16) {
      const batch = scoped.filter(s => cities.slice(i,i+16).includes(s.city));
      if (batch.length && (batch.length !== 16 || !batch.some(s => s.points.length)))
        throw Error("Incomplete regional group");
    }
  }
  const out = JSON.stringify({ v: 1, slices });
  if (out.length > 120000) throw Error("Split into smaller batches before delivery");
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const day = process.argv[2] || new Intl.DateTimeFormat("en-CA", {timeZone: "America/Chicago"}).format(new Date());
  process.stdout.write(prepare(JSON.parse(readFileSync(0, "utf8")), day));
}
