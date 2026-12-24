import { and, eq, inArray, lte, sql, isNull } from "drizzle-orm";
import { schema, type DB } from "@/db";
import { ACTIVE_STATUSES, PRIORITY_LABEL, STATUS_LABEL } from "./constants";
import { assignedEvents } from "./event-plans";
import { addDays } from "./dates";
import { onVisit } from "./work-order-list";
import type { TabKey } from "./tabs";

export type DayItem = {
  id: string;
  title: string;
  detail: string;
  href: string;
  day: string | null;
  time?: string;
  sortTime?: number;
  late?: boolean;
  important?: boolean;
  canFinish?: boolean;
  kind: "order" | "event" | "schedule";
  event?: { key: string; plan: string; shared: boolean };
};
type Options = { orgId: string; userId: string; hidden: TabKey[]; today: string; zone: string; now: Date };
export async function myDay(db: DB, { orgId, userId, hidden, today, zone, now }: Options) {
  const { workOrders: w, pmTasks: p, locations: l, eventPlans: plans } = schema;
  const through = addDays(today, 7);
  const result: DayItem[] = [];
  const work = !hidden.includes("work-orders"),
    routine = !hidden.includes("maintenance"),
    code = !hidden.includes("compliance");
  if (work) {
    const orders = await db
      .select({
        id: w.id,
        title: w.title,
        number: w.number,
        due: w.dueDate,
        scheduled: w.scheduledFor,
        pm: w.pmTaskId,
        status: w.status,
        priority: w.priority,
        vendor: w.vendorId,
        approval: w.approvalStatus,
        room: l.name,
        visit: sql<boolean>`${onVisit}`,
      })
      .from(w)
      .leftJoin(l, and(eq(l.id, w.locationId), eq(l.orgId, orgId)))
      .where(and(eq(w.orgId, orgId), eq(w.assignedToId, userId), inArray(w.status, ACTIVE_STATUSES)));
    for (const o of orders) {
      const scheduled = o.scheduled?.slice(0, 10);
      const day = scheduled && (!o.due || scheduled < o.due) ? scheduled : o.due;
      const time = day && day === scheduled ? o.scheduled?.slice(11, 16) : undefined;
      const state =
        o.approval === "pending"
          ? "Needs approval"
          : o.approval === "rejected"
            ? "Rejected"
            : o.visit
              ? "On visit"
              : STATUS_LABEL[o.status];
      const important = ["urgent", "high"].includes(o.priority);
      result.push({
        id: o.id,
        kind: "order",
        title: o.title,
        href: "/work-orders/" + o.id,
        day,
        time,
        important,
        canFinish:
          !o.vendor && !o.visit && o.status !== "on_hold" && ["approved", "not_required"].includes(o.approval),
        detail: [
          (o.pm ? "Maintenance " : "") + "#" + o.number,
          important ? PRIORITY_LABEL[o.priority] : "",
          o.room,
          state,
        ]
          .filter(Boolean)
          .join(" · "),
      });
    }
  }
  if (routine || code) {
    // A generated order owns this occurrence, even after reassignment.
    const rows = await db
      .select({ id: p.id, title: p.title, date: p.nextDueDate, code: p.compliance, room: l.name })
      .from(p)
      .leftJoin(l, and(eq(l.orgId, orgId), eq(l.id, p.locationId)))
      .leftJoin(w, and(eq(w.orgId, orgId), eq(w.pmTaskId, p.id), inArray(w.status, ACTIVE_STATUSES)))
      .where(
        and(
          eq(p.orgId, orgId),
          eq(p.active, true),
          eq(p.assignedToId, userId),
          lte(p.nextDueDate, through),
          routine && code ? undefined : eq(p.compliance, code),
          work ? isNull(w.id) : undefined,
        ),
      );
    for (const r of rows)
      result.push({
        kind: "schedule",
        id: r.id,
        title: r.title,
        day: r.date,
        href: "/maintenance/" + r.id,
        detail: [r.code ? "Inspection" : "Maintenance", r.room].filter(Boolean).join(" · "),
      });
  }
  if (!hidden.includes("calendar")) {
    const jobs = await assignedEvents(orgId, userId, today, zone, db, through);
    const shared = jobs.length
      ? await db
          .select({ ids: sql<string[]>`${plans.details}->'sharedTasks'` })
          .from(plans)
          .where(eq(plans.orgId, orgId))
      : [];
    const references = new Set(shared.flatMap((r) => r.ids ?? []));
    for (const j of jobs)
      result.push({
        kind: "event",
        id: j.ref,
        title: j.task,
        day: j.due,
        time: j.time,
        sortTime: j.at,
        late: !!j.time && j.at < +now,
        href: "/events/" + j.id + "#" + (j.teardown ? "teardown" : "setup"),
        detail: [
          j.event,
          j.category || (j.teardown ? "Teardown" : "Setup"),
          j.location,
          references.has(j.ref) ? "Shared" : "",
        ]
          .filter(Boolean)
          .join(" · "),
        event: { key: j.key, plan: j.id, shared: references.has(j.ref) },
        canFinish: true,
      });
  }
  const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: zone });
  const time = (r: DayItem) => (r.sortTime != null ? clock.format(new Date(r.sortTime)) : r.time || "99:99");
  for (const r of result) r.late = !!r.day && (r.day < today || (r.day === today && !!r.late));
  return result.sort(
    (a, b) =>
      (a.day ?? today).localeCompare(b.day ?? today) ||
      time(a).localeCompare(time(b)) ||
      Number(!!b.important) - Number(!!a.important) ||
      a.title.localeCompare(b.title),
  );
}
