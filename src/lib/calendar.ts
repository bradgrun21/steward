import { and, eq, gte, isNotNull, lte, ne, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ACTIVE_STATUSES } from "./constants";
import { addDays, addInterval } from "./dates";
import { locationOptions } from "./queries";

const { pmTasks, workOrders, vendors } = schema;

export const EVENT_TYPES = ["maintenance", "inspection", "work_order"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const EVENT_LABEL: Record<EventType, string> = {
  maintenance: "Scheduled maintenance",
  inspection: "Inspection",
  work_order: "Work order",
};

// each type has a symbol as well as a colour
export const EVENT_STYLE: Record<EventType, { icon: string; chip: string }> = {
  maintenance: { icon: "↻", chip: "bg-emerald-50 text-emerald-900 border-emerald-600" },
  inspection: { icon: "⚑", chip: "bg-violet-50 text-violet-900 border-violet-600" },
  work_order: { icon: "→", chip: "bg-sky-50 text-sky-900 border-sky-600" },
};

export type CalendarEvent = {
  key: string;
  date: string; // YYYY-MM-DD
  time: string | null; // "09:30"
  type: EventType;
  title: string;
  href: string;
  trade: string | null;
  siteId: string | null;
  vendorId: string | null;
  vendor: string | null;
  location: string | null;
  done: boolean;
  /** a future round of a recurring task that has no work order yet */
  planned: boolean;
  focusCount?: number;
};

export type CalendarFilter = { type?: string; trade?: string; site?: string; vendor?: string };

/** Everything with a date between `from` and `to` (inclusive). */
export async function calendarEvents(orgId: string, from: string, to: string): Promise<CalendarEvent[]> {
  const db = await getDb();
  const [tasks, wos, locs, vendorRows] = await Promise.all([
    db.select().from(pmTasks).where(and(eq(pmTasks.orgId, orgId), eq(pmTasks.active, true))),
    db
      .select()
      .from(workOrders)
      .where(
        and(
          eq(workOrders.orgId, orgId),
          ne(workOrders.status, "cancelled"),
          or(
            and(isNotNull(workOrders.dueDate), gte(workOrders.dueDate, addDays(from, -1)), lte(workOrders.dueDate, to)),
            and(isNotNull(workOrders.scheduledFor), gte(workOrders.scheduledFor, from), lte(workOrders.scheduledFor, `${to}T99`)),
          ),
        ),
      ),
    locationOptions(orgId),
    db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.orgId, orgId)),
  ]);
  const loc = new Map(locs.map((l) => [l.id, l]));
  const siteOf = (id: string | null) => (id ? (loc.get(id)?.parentId ?? id) : null);
  const vendorName = new Map(vendorRows.map((v) => [v.id, v.name]));
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const events: CalendarEvent[] = [];

  const hasOpen = new Set<string>();
  for (const w of wos) {
    if (w.pmTaskId && ACTIVE_STATUSES.includes(w.status)) hasOpen.add(w.pmTaskId);
    const date = w.scheduledFor ? w.scheduledFor.slice(0, 10) : w.dueDate;
    if (!date || date < from || date > to) continue;
    const task = w.pmTaskId ? taskById.get(w.pmTaskId) : undefined;
    events.push({
      key: `w${w.id}`,
      date,
      time: w.scheduledFor?.includes("T") ? w.scheduledFor.slice(11, 16) : null,
      type: task ? (task.compliance ? "inspection" : "maintenance") : w.pmTaskId ? "maintenance" : "work_order",
      title: w.title,
      href: `/work-orders/${w.id}`,
      trade: w.category,
      siteId: siteOf(w.locationId),
      vendorId: w.vendorId,
      vendor: w.vendorId ? (vendorName.get(w.vendorId) ?? null) : null,
      location: w.locationId ? (loc.get(w.locationId)?.label ?? null) : null,
      done: w.status === "done",
      planned: false,
    });
  }

  for (const t of tasks) {
    let d = t.nextDueDate;
    for (let i = 0; i < 400 && d <= to; i++) {
      // the next round already shows as its work order
      const covered = i === 0 && hasOpen.has(t.id);
      if (d >= from && !covered) {
        events.push({
          key: `t${t.id}${d}`,
          date: d,
          time: null,
          type: t.compliance ? "inspection" : "maintenance",
          title: t.title,
          href: `/maintenance/${t.id}`,
          trade: t.category,
          siteId: siteOf(t.locationId),
          vendorId: t.vendorId,
          vendor: t.vendorId ? (vendorName.get(t.vendorId) ?? null) : null,
          location: t.locationId ? (loc.get(t.locationId)?.label ?? null) : null,
          done: false,
          planned: true,
        });
      }
      d = addInterval(d, t.intervalValue, t.intervalUnit);
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? "") || a.title.localeCompare(b.title));
}

export function applyFilter(events: CalendarEvent[], f: CalendarFilter): CalendarEvent[] {
  return events.filter(
    (e) =>
      (!f.type || e.type === f.type) &&
      (!f.trade || e.trade === f.trade) &&
      (!f.site || e.siteId === f.site) &&
      (!f.vendor || e.vendorId === f.vendor),
  );
}
