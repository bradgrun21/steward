import { eventsEnabled } from "./events-switch";
import type { DB } from "@/db";
import type { Session } from "./auth";
import { inventoryScope, type Item } from "./inventory";
import { allowedLocations, listItems, verifiedInventory } from "./inventory-data";
import { assess, poolKey, pools, windowFor, type Hold } from "./reservations";
import { schedule } from "./event-plans";

export async function equipment(db: DB, session: Session, data: Awaited<ReturnType<typeof schedule>>, items?: Item[]) {
  if (!eventsEnabled || session.hidden.includes("calendar")) return null;
  const scope = await verifiedInventory(db, inventoryScope(session));
  if (!scope) return null;
  const catalog = pools(items ?? await listItems(db, scope), scope.buildings);
  const sites = new Map(scope.buildings.map(b => [b.id, b.campus]));
  const rooms = new Map((await allowedLocations(db, scope)).map(r => [r.id, sites.get(r.buildingId)]));
  const destinations = new Map<string, string>();
  const holds: Hold[] = [];
  for (const e of data.events) {
    const p = data.byKey.get(e.key);
    const match = (s: string) => [...new Set([...sites.values()].filter(site => new RegExp("\\b" + site.split(" ")[0] + "\\b", "i").test(s)))];
    const explicit = match(p?.details.campus ?? "");
    const mapped = [...new Set(e.roomIds.map(id => rooms.get(id)).filter(Boolean))];
    const choices = explicit.length ? explicit : mapped.length ? mapped : match(e.location + " " + e.title);
    const destination = choices.length === 1 ? choices[0] ?? "" : "";
    destinations.set(e.id, destination);
    if (!p) continue;
    for (const booking of p.details.equipment ?? []) holds.push({ plan: p.id, title: e.title, destination, booking, ...windowFor(+e.startsAt, +e.endsAt, booking) });
  }
  const byPool = new Map(catalog.map(pool => [pool.key, pool]));
  const groups = new Map<string, Hold[]>();
  for (const h of holds) {
    const key = poolKey(h.booking);
    const group = groups.get(key) ?? [];
    group.push(h); groups.set(key, group);
  }
  const rows = holds.map(h => {
    const key = poolKey(h.booking), pool = byPool.get(key);
    return { ...h, key, pool, ...assess(h, groups.get(key)!, pool) };
  }).sort((a, b) => a.start - b.start);
  const now = Date.now();
  return { catalog, holds, rows, destinations, upcoming: rows.filter(h => h.end > now) };
}
