import {addSteps} from "./event-automation";
import { attachLayout } from "./room-layout";
import { setBooking,poolKey } from "./reservations";
import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { isStaff } from "./queries";
import { z } from "zod";
import { schema, type DB } from "@/db";
import type { CalendarEventRow as Event, EventTask, SeriesPayload } from "@/db/schema";
import { addDays, daysBetween, formatDateTime } from "./dates";
import { eventDay } from "./event-rules";
import { snapshot } from "./event-plans";

const { calendarEvents: c, eventPlans: p, eventTasks: t, eventRules: r, users: u, workOrders: w } = schema;
export class SeriesError extends Error { }

// A feed occurrence ends in its UTC instant. Never infer recurrence from a title.
export function seriesId(e: Pick<Event, "key" | "manual">) {
  const match = e.manual ? /^(manual:[0-9a-f-]+)\|\d+$/.exec(e.key) : /^(.+)\|\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.exec(e.key);
  if (!match) return "";
  return createHash("sha256").update((e.manual ? "manual:" : "feed:") + match[1]).digest("hex");
}

export function option(e: Event, zone: string) {
  return {
    id: e.id, series: seriesId(e), manual: e.manual, start: +e.startsAt, title: e.title,
    label: [e.title, formatDateTime(e.startsAt, zone), e.location].filter(Boolean).join(" · ")
  };
}

export function taskPayload(task: EventTask, event: Event, zone: string, fd: FormData): SeriesPayload {
  return {
    kind: "task", id: task.id, shared: fd.get("completion") === "shared", title: task.title, owner: task.assignedToId,
    category:task.category, teardown: task.teardown, minutes:task.relativeMinutes, offset: task.due ? daysBetween(eventDay(event.startsAt, zone), task.due) : null
  };
}

async function apply(tx: DB, e: Event, x: SeriesPayload, zone: string) {
  const orgId = e.orgId;
  await tx.insert(p).values({ orgId, ...snapshot(e) }).onConflictDoNothing();
  const owned = and(eq(p.orgId, orgId), eq(p.key, e.key));
  const [plan] = await tx.select().from(p).where(owned).for("update");
  const d = plan.details;
  switch (x.kind) {
    case "timeline": if(!e.allDay)await addSteps(tx,plan,x.steps);return;
    case "layout":
      if(d.layout)return;
      attachLayout(d,x.layout);break;
    case "equipment":
      if(x.booking.quantity&&d.equipment?.some(b=>poolKey(b)===poolKey(x.booking))) return;
      setBooking(d,x.booking);break;
    case "task": {
      const [source] = await tx.select().from(t).where(and(eq(t.id, x.id), eq(t.orgId, orgId)));
      if (!source || source.planId === plan.id || d.sharedTasks?.includes(x.id)) return;
      if (await tx.$count(t, and(eq(t.orgId, orgId), eq(t.planId, plan.id), eq(t.copiedFrom, x.id)))) return;
      if (x.shared) d.sharedTasks = [...d.sharedTasks ?? [], x.id];
      else {
        const owner = x.owner ? (await tx.select().from(u).where(and(eq(u.id, x.owner), eq(u.orgId, orgId), eq(u.active, true), isStaff)))[0] : null;
        await tx.insert(t).values({
          orgId, planId: plan.id, category:x.category, copiedFrom: x.id, relativeMinutes:x.minutes??null, title: x.title, teardown: x.teardown,
          assignedToId: owner && !(owner.role === "staff" && owner.hiddenTabs.includes("calendar")) ? owner.id : null,
          due: x.offset === null ? null : addDays(eventDay(e.startsAt, zone), x.offset)
        }).onConflictDoNothing();
        return;
      }
      break;
    }
    case "contact":
      if (d.contact || d.phone || d.alerts) return;
      d.contact = x.name; d.phone = x.phone; break;
    case "file":
      if (d.files?.some(f => f.storedName === x.file.storedName)) return;
      d.files = [...d.files ?? [], x.file]; break;
    case "note":
      if (d.notes?.some(n => n.id === x.note.id)) return;
      d.notes = [x.note, ...d.notes ?? []]; break;
    case "order":
      if (!await tx.$count(w, and(eq(w.id, x.id), eq(w.orgId, orgId)))) return;
      d.orders = [...new Set([...d.orders ?? [], x.id])]; break;
  }
  await tx.update(p).set({ details: d }).where(owned);
}

export async function distribute(tx: DB, anchor: Event, zone: string, fd: FormData, payload: SeriesPayload) {
  const mode = fd.get("scope") || "one";
  if (mode === "one") return;
  const orgId = anchor.orgId, series = seriesId(anchor);
  const ids = [...new Set(fd.getAll("also").map(String))].filter(id => id !== anchor.id);
  const custom = mode === "pick";
  if (!["pick", "all", "future"].includes(String(mode)) || (!custom && !series) || (custom && !ids.length) || ids.some(id => !z.uuid().safeParse(id).success))
    throw new SeriesError("Select the additional events to include.");
  const since = mode === "future" ? anchor.startsAt : null;
  const candidates = await tx.select().from(c).where(and(eq(c.orgId, orgId), custom ? inArray(c.id, ids) : eq(c.manual, anchor.manual))).orderBy(c.id).for("share");
  const dates = candidates.filter(e => e.id !== anchor.id && (custom || seriesId(e) === series && (!since || e.startsAt >= since)));
  if (dates.length !== ids.length || dates.some(e => !ids.includes(e.id))) throw new SeriesError("The dates changed. Refresh before applying this assignment.");
  for (const date of dates) await apply(tx, date, payload, zone);
  if (!anchor.manual && !custom && fd.has("follow") && (payload.kind!=="equipment"||payload.booking.quantity>0)) {
    if(payload.kind==="timeline"){
      const rules=await tx.select().from(r).where(and(eq(r.orgId,orgId),eq(r.series,series))).for("update");
      if(rules.some(row=>row.payload.kind==="timeline"))throw new SeriesError("A schedule already follows this series. Uncheck later dates or stop the old schedule first.");
    }
    if(payload.kind==="layout"){
      const rules=await tx.select().from(r).where(and(eq(r.orgId,orgId),eq(r.series,series))).for("update");
      if(rules.some(row=>row.payload.kind==="layout"))throw new SeriesError("A layout already follows this series. Uncheck later dates or stop that series assignment first.");
    }
    if(payload.kind==="equipment"){
      const existing=await tx.select().from(r).where(and(eq(r.orgId,orgId),eq(r.series,series))).for("update");
      if(existing.some(row=>row.payload.kind==="equipment"&&poolKey(row.payload.booking)===poolKey(payload.booking)))
        throw new SeriesError("This item already follows the series. Uncheck later dates or stop the existing series assignment first.");
    }
    if (payload.kind === "task" && payload.asana) {
      // Upgrade the original assignment in place when the owner enables matching later.
      const existing = await tx.select().from(r).where(and(eq(r.orgId,orgId),eq(r.series,series))).for("update");
      const prior = existing.find(row => row.payload.kind === "task" && row.payload.id === payload.id);
      if (prior) {
        if (prior.payload.kind !== "task" || prior.payload.shared) throw new SeriesError("Stop the shared assignment before switching to independent dates.");
        await tx.update(r).set({
          payload, since: !since || !prior.since ? null : since < prior.since ? since : prior.since,
          applied: [...new Set([...prior.applied, anchor.key, ...dates.map(d => d.key)])]
        }).where(and(eq(r.orgId,orgId),eq(r.id,prior.id)));
        return;
      }
    }
    await tx.insert(r).values({ orgId, series, since, payload, applied: [anchor.key, ...dates.map(d => d.key)] });
  }
}

// Reconcile after a successful feed refresh. Retain applied keys so edits,
// unlinks and removals on one date survive subsequent calendar refreshes.
export async function extendSeries(db: DB, orgId: string, zone: string) {
  const rules = await db.select({ id: r.id }).from(r).where(eq(r.orgId, orgId));
  if (!rules.length) return;
  const events = await db.select().from(c).where(and(eq(c.orgId, orgId), eq(c.manual, false)));
  const grouped = new Map<string, Event[]>();
  for (const e of events) {
    const key = seriesId(e);
    const list = grouped.get(key) ?? [];
    list.push(e); grouped.set(key, list);
  }
  for (const { id } of rules) await db.transaction(async tx => {
    const owned = and(eq(r.orgId, orgId), eq(r.id, id));
    const [rule] = await tx.select().from(r).where(owned).for("update");
    if (!rule) return;
    const added = (grouped.get(rule.series) ?? []).filter(e => (!rule.since || e.startsAt >= rule.since) && !rule.applied.includes(e.key));
    if (!added.length) return;
    for (const event of added) await apply(tx, event, rule.payload, zone);
    await tx.update(r).set({ applied: [...rule.applied, ...added.map(e => e.key)] }).where(owned);
  });
}
