import { eventProgress } from "@/lib/event-timing";
import { equipment } from "@/lib/reservation-data";
import { getDb, schema } from "@/db";
import { and, eq, notInArray } from "drizzle-orm";
import { todayIn } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";
import { schedule } from "@/lib/event-plans";
import { eventDay, campusFor, facilitiesBlocker, roomConflict } from "@/lib/event-rules";
import type { Session } from "./auth";

export async function eventOverview(session: Session) {
  if (session.hidden.includes("calendar")) throw new Error("Calendar access required");
  const { org } = session;
  const [data, rooms] = await Promise.all([schedule(org.id), locationOptions(org.id)]);
  const { events, plans, tasksByPlan, byKey, current } = data;
  const stock = await equipment(await getDb(), session, data);
  const warnings = new Map<string, string>();
  for (const row of stock?.rows ?? [])
    if (row.attention && (!warnings.has(row.plan) || row.status.startsWith("Short")))
      warnings.set(
        row.plan,
        row.status.startsWith("Short") ? "Shortage" : row.transfer ? "Transfer" : "Check stock",
      );
  const w = schema.workOrders;
  const repairs = session.hidden.includes("work-orders")
    ? []
    : await (
        await getDb()
      )
        .select({ id: w.id, room: w.locationId })
        .from(w)
        .where(and(eq(w.orgId, org.id), notInArray(w.status, ["done", "cancelled"])));
  const blockedRooms = new Set(repairs.map((r) => r.room));
  const openOrders = new Set(repairs.map((r) => r.id));
  const labels = new Map(rooms.map((r) => [r.id, r.label]));
  const today = todayIn(org.timezone);
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: org.timezone, hour: "numeric", minute: "2-digit" });
  // Only compare events within the room turnover window, in start order.
  const conflicts = new Set<string>();
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    for (let j = i + 1; j < events.length && +events[j].startsAt < +e.endsAt + 1800000; j++) {
      const other = events[j];
      if (!e.location && !e.roomIds.length) continue;
      if (roomConflict(e, other, byKey.get(e.key)?.details.campus, byKey.get(other.key)?.details.campus)) {
        conflicts.add(e.key);
        conflicts.add(other.key);
      }
    }
  }
  const rows = events.map((e) => {
    const plan = byKey.get(e.key);
    const places = e.roomIds.map((id) => labels.get(id) || "").filter(Boolean);
    const campus = campusFor(plan?.details.campus, places, e.location, e.title);
    const issues = [
      warnings.get(plan?.id ?? ""),
      e.roomIds.some((id) => blockedRooms.has(id)) || plan?.details.orders?.some((id) => openOrders.has(id))
        ? "Open repair"
        : "",
      conflicts.has(e.key) ? "Room conflict" : "",
      !e.roomIds.length && !e.location ? "Check room" : "",
    ].filter((s): s is string => !!s);
    return {
      ...eventProgress(e, tasksByPlan.get(plan?.id ?? "") ?? [], issues),
      eventKey: e.key,
      hidden:
        !!plan?.details.facilitiesHidden &&
        !facilitiesBlocker(plan.details, tasksByPlan.get(plan.id) ?? [], openOrders),
      manual: e.manual,
      id: plan?.id || e.id,
      title: e.title,
      campus,
      location: places.join(", ") || e.location,
      day: eventDay(e.startsAt, org.timezone),
      end: eventDay(new Date(e.endsAt.getTime() - 1), org.timezone),
      allDay: e.allDay,
      time: e.allDay ? "All day" : fmt.format(e.startsAt),
    };
  });
  return { rows, today, plans, current, tasksByPlan };
}
