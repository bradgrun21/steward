import { createHash } from "node:crypto";
import { z } from "zod";
import { addDays, formatDate } from "./dates";
import { cities, opportunity, type Opportunity } from "./owner-model";

type PermitSource = "TABC" | "Texas sales permits";
const fields = {
  TABC: "trade_name,address,address_2,city,state,submission_date,application_id,applicationstatus,license_type",
  "Texas sales permits":
    "outlet_name,outlet_address,outlet_city,outlet_state,outlet_naics_code,outlet_permit_issue_date",
};
function endpoint(source: PermitSource, filter: string) {
  const url = new URL("https://data.texas.gov/resource/" + (source === "TABC" ? "mxm5-tdpj" : "jrea-zgmq") + ".json");
  url.searchParams.set("$select", fields[source]);
  url.searchParams.set("$where", filter);
  return url;
}

const lookback = 21;
const pageSize = 1000;
export function permitsUrl(source: PermitSource, today: string, offset = 0) {
  const venues = source === "TABC";
  const city = venues ? "upper(city)" : "outlet_city";
  const state = venues ? "state" : "outlet_state";
  const date = venues ? "submission_date" : "outlet_permit_issue_date";
  const names = cities.map((c) => "'" + c.toUpperCase() + "'").join(",");
  const since = addDays(today, 1 - lookback);
  const url = endpoint(
    source,
    state + "='TX' AND " + city + " in (" + names + ") AND " + date + " >= '" + since + "T00:00:00.000'",
  );
  url.searchParams.set("$order", date + " DESC," + (venues ? "application_id" : "outlet_name") + " ASC,:id ASC");
  url.searchParams.set("$limit", String(pageSize));
  url.searchParams.set("$offset", String(offset));
  return url.href;
}
function stableKey(name: string, address: string, city: string) {
  const key = [name, address, city]
    .map((s) =>
      s
        .toLowerCase()
        .normalize("NFD")
        .replace(/\b(suite|ste|unit)\b\s*|#/g, "")
        .replace(/\bstreet\b/g, "st")
        .replace(/\broad\b/g, "rd")
        .replace(/\bavenue\b/g, "ave")
        .replace(/\bboulevard\b/g, "blvd")
        .replace(/[^a-z0-9]/g, ""),
    )
    .join("|");
  return "permit-" + createHash("sha256").update(key).digest("hex").slice(0, 24);
}
function clean(value: unknown) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}
const quote = (s: string) => "'" + s.replaceAll("'", "''") + "'";

// Select only public premises fields. No proprietor, taxpayer or mailing-address data.
export function parsePermits(source: PermitSource, body: string, today: string): Opportunity[] {
  const rows = permitRows.parse(JSON.parse(body));
  const result = new Map<string, Opportunity>();
  collectPermits(source, rows, today, result);
  return [...result.values()];
}

const permitRows = z.array(z.record(z.string(), z.unknown()));

// Count raw rows for pagination, even when none on a page match our trades.
// Fail the source for a retry if pagination stalls instead of reporting a partial scan.
export async function readPermits(
  source: PermitSource,
  day: string,
  fetchText: (url: string) => Promise<string>,
): Promise<Opportunity[]> {
  const result = new Map<string, Opportunity>();
  const pages = new Set<string>();
  const deadline = Date.now() + 120_000;
  for (let offset = 0; ; offset += pageSize) {
    if (Date.now() >= deadline) throw Error("Permit pagination timed out");
    const body = await fetchText(permitsUrl(source, day, offset));
    const rows = permitRows.max(pageSize).parse(JSON.parse(body));
    if (rows.length === pageSize) {
      const fingerprint = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
      if (pages.has(fingerprint)) throw Error("Permit source repeated a page");
      pages.add(fingerprint);
    }
    collectPermits(source, rows, day, result);
    if (rows.length < pageSize) return [...result.values()];
  }
}

function collectPermits(
  source: PermitSource,
  rows: z.infer<typeof permitRows>,
  today: string,
  result: Map<string, Opportunity>,
) {
  const venues = source === "TABC";
  const oldest = addDays(today, 1 - lookback);
  if (
    rows.length &&
    !rows.some((row) => (venues ? row.submission_date && row.city : row.outlet_permit_issue_date && row.outlet_city))
  )
    throw Error("Unrecognized permit data");
  for (const row of rows) {
    const place = clean(venues ? row.city : row.outlet_city).toUpperCase();
    const city = cities.find((c) => c.toUpperCase() === place);
    const date = clean(venues ? row.submission_date : row.outlet_permit_issue_date).slice(0, 10);
    if (
      !city ||
      (venues ? row.state : row.outlet_state) !== "TX" ||
      !z.iso.date().safeParse(date).success ||
      date < oldest ||
      date > today
    )
      continue;
    const name = clean(venues ? row.trade_name : row.outlet_name);
    const address = venues
      ? [clean(row.address), clean(row.address_2)].filter(Boolean).join(" ")
      : clean(row.outlet_address);
    if (
      !name ||
      !/^\d/.test(address) ||
      address.length > 145 ||
      /\b(apartment|apt|residence|p\.?o\.?\s*box|pmb)\b/i.test(address)
    )
      continue;
    if (/\b(mobile|online|food truck|vending|home based)\b/i.test(name)) continue;
    const application = clean(row.application_id);
    if (venues) {
      if (
        !/^\d+$/.test(application) ||
        !/^(received|pending)\b/i.test(clean(row.applicationstatus)) ||
        !["MB", "BG", "BE", "FB", "N", "NE", "RM", "P", "BQ", "BF", "Q"].includes(clean(row.license_type))
      )
        continue;
    } else {
      // Fixed-site restaurants, hotels, supermarkets, gyms and theaters.
      if (!/^(7225\d\d|7211\d\d|445110|713940|512131)$/.test(clean(row.outlet_naics_code))) continue;
    }
    const id = stableKey(name, address, city);
    if (result.has(id)) continue;
    const href = endpoint(
      source,
      venues
        ? "application_id=" + quote(application)
        : "outlet_city=" +
            quote(place) +
            " AND outlet_address=" +
            quote(String(row.outlet_address)) +
            " AND outlet_name=" +
            quote(String(row.outlet_name)),
    ).href;
    const evidence = venues ? "TABC application filed " : "Texas sales permit issued ";
    const card = opportunity.safeParse({
      id,
      name,
      cities: [city],
      service: "Commercial cleaning",
      kind: "Permit",
      checked: today,
      reason: address + ", " + city + ". " + evidence + formatDate(date) + ". No cleaning request confirmed.",
      step: "Verify the business and location first. Ask the manager who handles floor care and recurring cleaning. A filing alone does not establish an opening date.",
      contact: "Find the site manager",
      portal:
        "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent([name, address, city, "TX"].join(", ")),
      sources: [{ label: venues ? "TABC application " + application : "Texas permit record", href }],
      draft:
        "Hi, I’m with Grun Solutions in the Valley. Who handles cleaning for " +
        name +
        " in " +
        city +
        ", and would a quote for recurring cleaning or a backup crew be helpful?",
    });
    if (card.success) result.set(id, card.data);
  }
}
