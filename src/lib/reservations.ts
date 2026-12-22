import type { EventDetails, Reservation } from "@/db/schema";
import { stockRows, type Building, type Item } from "./inventory";

export type Pool = { key: string; item: string; building: string; name: string; campus: string; origin: string; count: number; incomplete: boolean; unit: string; spots: string[] };
export const poolKey = (b: Pick<Reservation, "item" | "building">) => b.item + "/" + b.building;
export function pools(items: Item[], buildings: Building[]) {
  const result = new Map<string, Pool>();
  for (const item of items) {
    if (item.state !== "approved" || item.restricted) continue;
    for (const row of stockRows(item)) {
      const building = buildings.find(b => b.id === row.buildingId);
      if (!building) continue;
      const key = poolKey({ item: item.id, building: building.id });
      const pool: Pool = result.get(key) ?? { key, item: item.id, building: building.id, name: item.name, campus: building.campus, origin: building.name, count: 0, incomplete: false, unit: item.unit, spots: [] };
      pool.count += row.quantity ?? 0;
      pool.incomplete ||= row.quantity === null;
      pool.spots.push(row.spot + " · " + (row.quantity ?? "uncounted"));
      result.set(key, pool);
    }
  }
  return [...result.values()];
}

export function setBooking(d: EventDetails, b: Reservation) {
  d.equipment = (d.equipment ?? []).filter(other => poolKey(other) !== poolKey(b));
  if (b.quantity > 0) d.equipment.push(b);
}

export type Hold = { plan: string; title: string; destination: string; start: number; end: number; booking: Reservation };
export function windowFor(start: number, end: number, b: { before: number; after: number }) {
  return { start: start - b.before * 60000, end: end + b.after * 60000 };
}

// Half-open intervals. Only simultaneous bookings consume the same stock.
export function availability(holds: Hold[], plan: string, key: string, start: number, end: number) {
  const changes = new Map<number, number>();
  const conflicts: Hold[] = [];
  for (const h of holds) {
    if (h.plan === plan || poolKey(h.booking) !== key || h.end <= start || h.start >= end) continue;
    conflicts.push(h);
    const a = Math.max(start, h.start), b = Math.min(end, h.end);
    changes.set(a, (changes.get(a) ?? 0) + h.booking.quantity);
    changes.set(b, (changes.get(b) ?? 0) - h.booking.quantity);
  }
  let peak = 0, current = 0;
  for (const [, delta] of [...changes].sort(([a], [b]) => a - b)) {
    current += delta;
    peak = Math.max(peak, current);
  }
  return { peak, conflicts };
}

export function assess(hold: Hold, all: Hold[], pool?: Pool) {
  const { booking: b, plan, start, end, destination } = hold;
  const { peak, conflicts } = availability(all, plan, poolKey(b), start, end);
  const missing = !pool || pool.unit !== b.unit;
  const transfer = !!pool && !!destination && pool.campus !== destination;
  const short = Math.max(0, peak + b.quantity - (pool?.count ?? 0));
  const status = missing ? "Check inventory" : short ? (pool.incomplete ? "Confirm count · gap " : "Short ") + short : pool.incomplete ? "Partial count" : peak ? "Overlap covered" : "Available";
  return { status, peak, conflicts, attention: missing || !!short || transfer || !!pool?.incomplete || !destination, transfer };
}
