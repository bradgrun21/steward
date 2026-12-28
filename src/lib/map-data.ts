import { eventsEnabled } from "./events-switch";
import { and, eq, inArray, isNotNull, asc } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Session } from "./auth";
import { dayPlan, reviewOn } from "./cleaning";
import { cleanArea, middle } from "./areas";
import { ACTIVE_STATUSES } from "./constants";
import { dueLabel, formatDate } from "./dates";
import { healthSummary } from "./unit-health";
import { fleetRecords } from "./unit-records";
import { dollars } from "./money";
import { cleaningSpot, dueSpot, legends, type Spot, type Layer } from "./map-layer";

export function allowedLayers(hidden: Session["hidden"]) {
  const layers: Layer[] = [];
  if (!hidden.includes("assets")) {
    if (!hidden.includes("work-orders") && !hidden.includes("invoices")) layers.push("health");
    if (!hidden.includes("maintenance") || !hidden.includes("compliance")) layers.push("service");
  }
  if (eventsEnabled && !hidden.includes("calendar") && !hidden.includes("locations")) layers.push("cleaning");
  return layers;
}
export async function mapData({ org, hidden }: Session, layer: Layer, today: string, day: string) {
  if (!allowedLayers(hidden).includes(layer)) throw Error("Layer unavailable");
  const db = await getDb(),
    { assets: a, workOrders: w, pmTasks: t, locations: l, cleaningDays: c } = schema;
  const spots: Spot[] = [];
  if (layer === "cleaning") {
    const [plan, [record], areas] = await Promise.all([
      dayPlan(org, day),
      db
        .select({ done: c.done, sent: c.sentAt })
        .from(c)
        .where(and(eq(c.orgId, org.id), eq(c.day, day))),
      db
        .select({ id: l.id, name: l.name, map: l.areaMapId, dots: l.area })
        .from(l)
        .where(and(eq(l.orgId, org.id), isNotNull(l.areaMapId))),
    ]);
    const approved = !!(plan.approvedAt || record?.sent || !reviewOn(org.cleaning));
    const rooms = new Map(plan.rooms.map((r) => [r.id, r]));
    for (const area of areas) {
      const dots = cleanArea(area.dots);
      if (!dots || !area.map) continue;
      const room = rooms.get(area.id);
      const status = cleaningSpot(!!room, !!record?.done.includes(area.id), approved, day < today);
      spots.push({
        id: area.id,
        map: area.map,
        name: area.name,
        dots,
        ...middle(dots),
        ...status,
        detail: legends.cleaning[status.tone] + " · " + formatDate(day),
        facts: room
          ? [
              room.tasks.join(" · "),
              ...room.events.map((e) => e.title + " · " + e.when),
              room.freeFrom,
            ].filter(Boolean)
          : [],
        links: [
          { label: "Cleaning list", href: "/cleaning?day=" + day },
          { label: "Room", href: "/locations/" + area.id },
        ],
      });
      rooms.delete(area.id);
    }
    return { spots, missing: rooms.size };
  }
  const all = await db
    .select()
    .from(a)
    .where(and(eq(a.orgId, org.id), eq(a.status, "active")));
  const eligible = all.filter((u) => layer === "service" || !u.kind);
  const units = eligible.filter((u) => u.pinMapId && u.pinX !== null && u.pinY !== null);
  const ids = units.map((u) => u.id);
  const [records, jobs, tasks] = await Promise.all([
    layer === "health" ? fleetRecords(org.id, ids, org.timezone) : null,
    layer === "health" && ids.length
      ? db
          .select({ id: w.id, unit: w.assetId, title: w.title, number: w.number })
          .from(w)
          .where(and(eq(w.orgId, org.id), inArray(w.assetId, ids), inArray(w.status, ACTIVE_STATUSES)))
      : [],
    layer === "service"
      ? db
          .select({
            id: t.id,
            title: t.title,
            unit: t.assetId,
            others: t.moreAssetIds,
            due: t.nextDueDate,
            code: t.compliance,
          })
          .from(t)
          .where(and(eq(t.orgId, org.id), eq(t.active, true)))
          .orderBy(asc(t.nextDueDate))
      : [],
  ]);
  const schedules = new Map<string, Array<(typeof tasks)[number]>>();
  for (const task of tasks) {
    if (hidden.includes(task.code ? "compliance" : "maintenance")) continue;
    for (const id of new Set([task.unit, ...task.others])) {
      if (!id) continue;
      if (!schedules.has(id)) schedules.set(id, []);
      schedules.get(id)!.push(task);
    }
  }
  for (const u of units) {
    const base = { id: u.id, name: u.name, x: u.pinX!, y: u.pinY!, map: u.pinMapId! };
    const links = [{ label: "Equipment", href: "/assets/" + u.id }];
    if (records) {
      const h = healthSummary(u, records.get(u.id) ?? [], today);
      const work = jobs.filter((j) => j.unit === u.id);
      const tone = legends.health.indexOf(h.band);
      spots.push({
        ...base,
        tone,
        badge: h.rating === "Incomplete" ? (h.critical ? "!" : "?") : String(h.upper),
        detail: (h.critical ? "Inspect now" : h.rating) + " · " + h.label,
        facts: [
          h.loss ? "Largest factor · " + h.loss : "",
          h.age === null ? "Age unknown" : h.age.toFixed(1) + " years old",
          "Confirmed repairs · " + dollars(h.repairCents),
          "Replacement · " + (u.replacementCost ? dollars(u.replacementCost * 100) : "Unknown"),
          work.length + (work.length === 1 ? " open work order" : " open work orders"),
          h.pending ? h.pending + " records need review" : "",
        ].filter(Boolean),
        links: [
          ...work.map((j) => ({ label: "#" + j.number + " " + j.title, href: "/work-orders/" + j.id })),
          ...links,
          { label: "+ Work order", href: "/work-orders/new?asset=" + u.id },
        ],
      });
    } else {
      const list = schedules.get(u.id) ?? [],
        date = list[0]?.due;
      spots.push({
        ...base,
        ...dueSpot(date, today),
        detail: date ? dueLabel(date, today) + " · " + formatDate(date) : "No visible scheduled service",
        facts: [],
        links: [
          ...list.map((task) => ({
            label: task.title + " · " + formatDate(task.due),
            href: "/maintenance/" + task.id,
          })),
          ...links,
        ],
      });
    }
  }
  return { spots, missing: eligible.length - units.length };
}
