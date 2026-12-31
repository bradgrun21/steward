import { and, eq, like, or, sql } from "drizzle-orm";
import { schema, type DB } from "@/db";
import { todayIn } from "./dates";
import { activeOwner } from "./owner-discovery";
import { assembleBook } from "./owner-store";
import { facts } from "./owner-fit";
import { leadEmails, leadNumbers, type Lead } from "./owner-model";
import { readSlice, marketTerm, trades as marketTrades } from "./rgv-market";
import { getEmployers, type EmployerData } from "./rgv-employers";
import { analyze, keyOf, mergeResearch, places, type Research, type Review } from "./rent-finder";
import { parseRentBatch, research, reviewInput } from "./rent-input";

const { ownerRecords: r, ownerBinding: b } = schema;
type Scope = { ownerId: string; orgId: string };
const prefix = "market:rent:";
const summary = prefix + "scan";
export const reviewKey = (city: string, service: string) => prefix + "review:" + keyOf(city,service);
const within = (scope: Scope) => and(eq(r.orgId,scope.orgId),eq(r.ownerId,scope.ownerId));
const todayCT = () => todayIn("America/Chicago");

function eligible(leads: Lead[]) {
  const blocked = leads.filter(l => l.blocked);
  const numbers = new Set(blocked.flatMap(leadNumbers));
  const emails = new Set(blocked.flatMap(leadEmails));
  return leads.filter(l => !l.blocked && l.stage !== "Pass" &&
    !leadNumbers(l).some(n => numbers.has(n)) && !leadEmails(l).some(e => emails.has(e)) &&
    ["Trade","Commercial trade"].includes(facts(l).trade))
    .map(l => ({ id:l.id,name:l.name,cities:l.cities,service:l.service }));
}

async function collect(db: Pick<DB,"select">, scope: Scope) {
  const items = await db.select({key:r.key,content:r.content,revision:r.revision}).from(r).where(and(within(scope),
    or(like(r.key,"market:%"),like(r.key,"lead:%"),like(r.key,"contact:%"))));
  const buyers = eligible(assembleBook(items.filter(i => !i.key.startsWith("market:"))).leads);
  const stored: Research = { keywords: [], searches: [] };
  const markets: Research = {keywords:[], searches:[]};
  const reviews: Review[] = [];
  let previous: { day?: string; employers?: EmployerData; invalid?: boolean } = {};
  for (const row of items) {
    if (/^market:(direct|named|spanish):/.test(row.key)) {
      const slice = readSlice(row.content);
      if (slice && row.key === "market:" + slice.kind + ":" + slice.city) {
        for (const [idx, volume, cents] of slice.points) {
          if (idx == null || !volume) continue;
          markets.keywords.push({ city:slice.city, service:marketTrades[idx].name, kind:slice.kind,
            term:marketTerm(idx,slice.city,slice.kind), checked:slice.checked, end:slice.end,
            volume, cpc:cents == null ? null : cents / 100 });
        }
      }
    }
    if (row.key === summary && row.content && typeof row.content === "object") previous = row.content;
    if (row.key.startsWith(prefix + "data:")) {
      const result = research.parse(row.content);
      stored.keywords.push(...result.keywords);
      stored.searches.push(...result.searches);
    }
    if (row.key.startsWith(prefix + "review:")) {
      const t = reviewInput.safeParse(row.content).data;
      if (t && row.key === reviewKey(t.city,t.service)) reviews.push({...t,revision:row.revision});
    }
  }
  return { buyers, stored, markets, reviews, previous };
}

// Daily in Central time, also on startup for incoming observations. No
// search credentials or private datasets in the repository.
export async function runRentScan(db: DB, startup = false, raw = process.env.STEWARD_RENT_RESEARCH, requestedBy?: Scope) {
  const today = todayCT();
  const [scope] = await activeOwner(db);
  if (!scope || (requestedBy && (scope.orgId !== requestedBy.orgId || scope.ownerId !== requestedBy.ownerId))) return;
  if (!startup) {
    const [last] = await db.select({day: sql<string>`${r.content} ->> 'day'`}).from(r)
      .where(and(within(scope),eq(r.key,summary)));
    if (last?.day === today) return;
  }
  let update: Research = { keywords:[], searches:[] };
  let invalid = false;
  try {
    if (raw) update = parseRentBatch(raw,today);
  } catch {
    if (requestedBy) return;
    invalid = true;
  }
  const fetched = await getEmployers();
  // Never hold a database lock during external calls.
  return db.transaction(async tx => {
    const [bound] = await activeOwner(tx).for("update",{of:b});
    if (!bound || bound.orgId !== scope.orgId || bound.ownerId !== scope.ownerId) return;
    const {buyers, reviews, stored, markets, previous} = await collect(tx,scope);
    const employers: EmployerData = {...previous.employers,...fetched};
    for (const [name,value] of Object.entries(employers)) {
      const [year,q] = value.period.split(" Q").map(Number);
      if (Date.parse(today) - Date.UTC(year,q * 3,1) > 365 * 86400000) delete employers[name];
    }
    const merged = mergeResearch(stored,update);
    const ranked = analyze({...mergeResearch(merged,markets), today, employers, buyers, reviews});
    const writes: {key:string;content:unknown}[] = [];
    const touched = new Set([...update.keywords,...update.searches].map(x => x.city));
    for (const city of touched) {
      const part = (data: Research) => ({keywords:data.keywords.filter(k=>k.city===city),
        searches:data.searches.filter(s=>s.city===city)});
      const content = part(merged);
      if (JSON.stringify(content) !== JSON.stringify(part(stored))) writes.push({key:prefix+"data:"+city,content});
    }
    const stats = { day:today, evaluated:ranked.length, cities:places.length,
      demand:ranked.filter(x=>x.demand).length, sampled:ranked.filter(x=>x.fresh).length,
      both:ranked.filter(x=>x.evidence===3).length, invalid };
    const top: Record<string,string[]> = {};
    for (const row of ranked) {
      const list = top[row.city] ??= [];
      if (list.length < 10 && row.review?.stage !== "Pass") list.push(row.trade.name);
    }
    // Never replace the owner's independent reviews with imported data.
    writes.push({key:summary,content:{...stats,employers,top}});
    await tx.insert(r).values(writes.map(w=>({...scope,...w}))).onConflictDoUpdate({
      target:[r.orgId,r.ownerId,r.key], set:{content:sql`excluded.content`,revision:sql`${r.revision} + 1`,updatedAt:new Date()},
    });
    return stats;
  });
}

export async function rentReport(db: DB, scope: Scope) {
  const {buyers,reviews,stored,markets,previous} = await collect(db,scope);
  const today = todayCT();
  const employers = previous.employers ?? {};
  // Edits, contact blocks and elapsed dates take effect immediately.
  const rows = analyze({...mergeResearch(stored,markets),today,buyers,reviews,employers});
  return {rows,today,employers,day:previous.day,invalid:!!previous.invalid};
}
