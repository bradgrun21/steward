import { clean, coverage, domainFor, nextStep, evidenceNames, stages, type Opportunity } from "./rent-finder";

export type Filters = { city?: string; q?: string; group?: string; show?: string; sort?: string; page?: string; service?: string };
export const path = "/organization/rank-rent";
export function paramsOf(values: Record<string, string | string[] | undefined>): Filters {
  const filters: Filters = {};
  for (const key of ["city","q","group","show","sort","page","service"] as const) {
    const v = values[key];
    if (typeof v === "string" && v.trim()) filters[key] = v.trim().slice(0,100);
  }
  return filters;
}
export function linkTo(params: Filters, change: Filters, download = false) {
  const query = new URLSearchParams();
  for (const [key,v] of Object.entries({...params,page:"",...change})) if (v) query.set(key,v);
  return path + (download ? "/export" : "") + (query.size ? "?" + query : "");
}
export const modes = ["Demand + web","Has demand","Web sample","Needs research","Partner matches",...stages];
export const sorts = ["Evidence first","Highest score","Most searches","Largest organic opening","Most partners"];
export function selectRows(rows: Opportunity[], f: Filters) {
  const words = clean(f.q || "").trim().split(/\s+/).filter(Boolean);
  const found = rows.filter(r => {
    if (f.city && f.city !== r.city && f.city !== r.county+" County") return false;
    if (f.group && f.group !== r.trade.group) return false;
    if (f.service && f.service !== r.trade.name) return false;
    const stage = r.review?.stage ?? "Explore";
    if (stage === "Pass" && f.show !== "Pass" && f.show !== "All stages") return false;
    if (words.length) {
      const target = clean([r.city,r.trade.name,r.trade.en,r.trade.es,r.trade.group,...r.trade.match].join(" "));
      if (!words.every(word=>target.includes(word))) return false;
    }
    switch (f.show) {
      case "Demand + web": return r.evidence === 3;
      case "Has demand": return !!r.demand;
      case "Web sample": return !!r.fresh;
      case "Needs research": return !r.demand || !r.fresh;
      case "Partner matches": return r.buyers.length > 0;
      default: return !f.show || f.show === "All stages" || stage === f.show;
    }
  });
  const metric = (r: Opportunity) => {
    switch (f.sort) {
      case "Highest score": return r.score;
      case "Most searches": return r.demand?.volume ?? -1;
      case "Largest organic opening": return r.fresh ? r.parts["Organic opening"] : -1;
      case "Most partners": return r.buyers.length;
      default: return 0;
    }
  };
  if (f.sort) found.sort((a,b)=>metric(b)-metric(a));
  return found;
}

export function csv(rows: Opportunity[]) {
  const cell = (x: unknown) => {
    const s = String(x ?? "");
    return '"' + (/^[\s]*[=+@-]/.test(s) ? "'" : "") + s.replaceAll('"','""') + '"';
  };
  const lines = [["City","County","Service","Sector","Score","Coverage","Monthly searches","Demand source",
    "Term","Period end","CPC USD","Local results","Sample size","Sample date","County employer worksites",
    "Potential partners","Stage","Next step","Domain idea (unverified)"].map(cell).join(",")];
  for (const r of rows) lines.push([r.city,r.county,r.trade.name,r.trade.group,r.score,coverage[r.evidence],
    r.demand?.volume,r.demand && evidenceNames[r.demand.kind],r.demand?.term,r.demand?.end,r.demand?.cpc,
    r.local,r.fresh?.results.length,r.fresh?.checked,r.worksites,r.buyers.length,r.review?.stage ?? "Explore",
    nextStep(r),domainFor(r.city,r.trade.name)].map(cell).join(","));
  return "\ufeff" + lines.join("\r\n");
}
