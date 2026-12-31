import { z } from "zod";
import type { Lead, leadCities } from "./owner-model";

export type RankResult = {
  status: "pending" | "found" | "outside" | "unverified" | "unavailable" | "no-local";
  position?: number;
  depth?: number;
  checked?: string;
};
export type LeadRank = {
  keyword: string;
  city: string;
  mapsUrl: string;
  searchUrl: string;
  domain?: string;
  note?: string;
  maps: RankResult;
  local: RankResult;
  organic: RankResult;
};

export const rankKeyword = z.string().trim().max(60)
  .regex(/^[\p{L}\p{M}\d '&+.,/()-]*$/u).refine(s => !s || /\p{L}/u.test(s));
export function websiteDomain(input: string) {
  if (!input || /[\s\\@]/.test(input)) return "";
  try {
    const url = new URL(/^https?:\/\//i.test(input) ? input : "https://" + input);
    const host = url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    if (url.port || host.length > 253 || !/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/.test(host)) return "";
    if (/(^|\.)(facebook\.com|instagram\.com|linktr\.ee|google\.com|goo\.gl|maps\.app|yelp\.com|linkedin\.com|tiktok\.com|youtube\.com|wa\.me|x\.com|apple\.com|squareup\.com|yellowpages\.com|nextdoor\.com)$/.test(host)) return "";
    return host;
  } catch { return ""; }
}
export const rankDomain = z.string().trim().max(2048)
  .refine(s => !s || !!websiteDomain(s)).transform(websiteDomain);

// The map is centered in the first listed city. Search uses that city's
// mobile market. A live search link cannot set the visitor's GPS location.
export const mapCenters: Record<(typeof leadCities)[number], string> = {
  McAllen: "26.2034,-98.2300", Edinburg: "26.3017,-98.1633", Mission: "26.2159,-98.3253",
  Palmview: "26.2334,-98.3709", Pharr: "26.1948,-98.1836", Weslaco: "26.1595,-97.9908",
  Alamo: "26.1837,-98.1231", Donna: "26.1704,-98.0519", Mercedes: "26.1498,-97.9136",
  Harlingen: "26.1906,-97.6961", Brownsville: "25.9017,-97.4975", "Los Fresnos": "26.0717,-97.4764",
  "San Juan": "26.1892,-98.1553", "San Benito": "26.1326,-97.6311", Alton: "26.2873,-98.3133",
  Elsa: "26.2934,-97.9931", Hidalgo: "26.1004,-98.2631", "La Feria": "26.1589,-97.8239",
  "La Joya": "26.2470,-98.4814", Palmhurst: "26.2584,-98.3181", "Peñitas": "26.2306,-98.4447",
  "Port Isabel": "26.0734,-97.2086", Raymondville: "26.4815,-97.7831", "Rio Grande City": "26.3798,-98.8203",
  Roma: "26.4051,-99.0159", "South Padre Island": "26.1118,-97.1681",
};

const categories: [RegExp, string][] = [
  [/electric(al|ian|\b)/, "electrician"], [/hvac|air condition|air & heat|a\/c\b/, "AC repair"],
  [/locksmith|lock & key|safe & lock/, "locksmith"], [/plumb/, "plumber"], [/roofing|roofer/, "roofing contractor"], [/fenc(e|ing)/, "fence contractor"],
  [/irrigation|sprinkler/, "sprinkler repair"], [/pressure wash|power wash/, "pressure washing"],
  [/junk removal/, "junk removal"], [/landscap|lawn|yard care/, "lawn service"], [/paint/, "painters"],
  [/appliance repair/, "appliance repair"], [/property management|commercial real estate/, "commercial property management"],
  [/pediatric dent/, "pediatric dentist"], [/dental|dentist/, "dentist"], [/dog groom/, "dog groomer"],
  [/veterinar/, "veterinarian"], [/urgent care/, "urgent care"], [/child ?care|daycare|preschool/, "daycare"],
  [/yoga/, "yoga studio"], [/fitness|\bgym\b/, "gym"], [/coffee|café|cafe\b/, "coffee shop"],
  [/bakery/, "bakery"], [/hotel|inn & suites/, "hotel"], [/bbq|barbecue/, "BBQ"],
  [/mexican (restaurant|kitchen)/, "Mexican restaurant"], [/restaurant|kitchen|taqueria/, "restaurant"],
  [/event venue|social events/, "event venue"], [/cleaning|janitorial/, "commercial cleaning"],
];

// A permit's service usually describes our offer. Do not rank a restaurant
// as a cleaning company just because the prospect needs a cleaner.
function inferTerm(lead: Lead) {
  const text = ["Prospect", "Referral"].includes(lead.kind)
    ? [lead.name, lead.service, lead.segment || ""] : [lead.name];
  for (const part of text) {
    const term = categories.find(([re]) => re.test(part.toLowerCase()));
    if (term) return term[1];
  }
  return "";
}

// [position, observed depth]. A null position means the full indicated
// prefix was checked. A failed lookup must never count as a negative.
const measured = (max: number) => z.tuple([z.number().int().positive().nullable(), z.number().int().positive().max(max)])
  .refine(([p, n]) => p === null || p <= n);
const uncertain = z.enum(["unavailable", "unverified"]);
export const rankSnapshot = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,72}$/), name: z.string().min(1).max(140), city: z.string().min(1).max(50),
  keyword: rankKeyword.refine(Boolean), domain: rankDomain.default(""), checked: z.iso.date(),
  note: z.string().trim().max(200).optional(),
  maps: z.union([measured(12), uncertain]),
  local: z.union([measured(3), uncertain, z.literal("no-local")]),
  organic: z.union([measured(10), uncertain]),
}).strict().refine(s => !Array.isArray(s.organic) || !!s.domain);
export type RankSnapshot = z.output<typeof rankSnapshot>;

export function matchesRank(lead: Lead, s: RankSnapshot) {
  return lead.id === s.id && lead.name === s.name && lead.cities[0] === s.city
    && (!lead.rankKeyword || lead.rankKeyword === s.keyword)
    && (!lead.rankDomain || lead.rankDomain === s.domain);
}
function result(value: RankSnapshot["local"] | undefined, checked?: string): RankResult {
  if (!value) return { status: "pending" };
  if (typeof value === "string") return { status: value, checked };
  const [position, depth] = value;
  return position === null ? { status: "outside", depth, checked } : { status: "found", depth, position, checked };
}
export function projectRank(lead: Lead, saved?: RankSnapshot): LeadRank | undefined {
  const same = saved && saved.id === lead.id && saved.name === lead.name && saved.city === lead.cities[0] ? saved : undefined;
  const keyword = lead.rankKeyword || same?.keyword || inferTerm(lead);
  if (!keyword) return;
  const city = lead.cities[0];
  const s = same?.keyword === keyword ? same : undefined;
  const domain = lead.rankDomain || same?.domain || undefined;
  const organic = (s?.domain || undefined) === domain ? s?.organic : undefined;
  return {
    city, keyword, domain, note: organic ? s?.note : undefined,
    mapsUrl: "https://www.google.com/maps/search/" + encodeURIComponent(keyword) + "/@" + mapCenters[city] + ",13z?hl=en&gl=us",
    searchUrl: "https://www.google.com/search?" + new URLSearchParams({ q: keyword + " " + city + " TX", hl: "en", gl: "us" }),
    maps: result(s?.maps, s?.checked), local: result(s?.local, s?.checked), organic: result(organic, s?.checked),
  };
}
