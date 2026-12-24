import type { CalendarEventRow, EventTask } from "@/db/schema";

export function readiness(tasks: Pick<EventTask, "teardown" | "done">[]) {
  const setup = tasks.filter(t => !t.teardown);
  if (!setup.length) return "Unreviewed";
  const left = setup.filter(t => !t.done).length;
  if (left) return left + " setup open";
  if (tasks.some(t => t.teardown) && tasks.every(t => t.done)) return "Complete";
  return "Ready";
}

export function eventDay(date: Date, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(date);
}

export function campusFor(override: string | undefined, labels: string[], location: string, title: string) {
  if (override) return override;
  const words = [location, title, ...labels].join(" ");
  const matches = ["Mission", "Edinburg"].filter(site => new RegExp("\\b" + site + "\\b", "i").test(words));
  if (matches.length === 1) return matches[0];
  return labels[0]?.split(" › ")[0] || location.split(",")[0] || "Unspecified";
}

export function roomConflict(e: CalendarEventRow, o: CalendarEventRow, campus?: string, otherCampus?: string) {
  if (o.key === e.key || o.orgId !== e.orgId) return null;
  const gap = Math.max(+o.startsAt - +e.endsAt, +e.startsAt - +o.endsAt) / 60000;
  if (gap >= 30) return null;
  const same = e.roomIds.some(id => o.roomIds.includes(id));
  const place = e.location.trim().toLowerCase();
  if (!same && (e.roomIds.length && o.roomIds.length || !place || place !== o.location.trim().toLowerCase() ||
    campusFor(campus, [], e.location, e.title) !== campusFor(otherCampus, [], o.location, o.title))) return null;
  return { gap, same };
}

// A hidden occurrence still occupies its calendar room. New work takes
// precedence over a previous decision to exclude it from the facilities queue.
export function facilitiesBlocker(
  details: import("@/db/schema").EventDetails,
  jobs: Pick<EventTask,"done">[],
  openOrders: Set<string>
) {
  if (jobs.some(j=>!j.done)) return "Finish or remove open event tasks first.";
  if (details.orders?.some(id=>openOrders.has(id))) return "Close or unlink open work orders first.";
  if (details.equipment?.some(r=>r.quantity>0)) return "Release equipment reservations first.";
  if (details.alerts) return "Turn off event alerts first.";
  return "";
}
