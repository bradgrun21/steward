import type { PmTask, WorkOrder } from "../db/schema";
import { ACTIVE_STATUSES } from "./constants";
import { addDays, addInterval, daysBetween, isValidDate } from "./dates";

type Details = "id" | "title" | "vendorId" | "locationId" | "assetId";
type Task = Pick<PmTask, Details | "active" | "nextDueDate" | "intervalValue" | "intervalUnit">;
type Order = Pick<WorkOrder, Details | "pmTaskId" | "status" | "vendorStatus" | "approvalStatus" | "scheduledFor" | "dueDate">;

export type Visit = {
  occurrence: string;
  vendorId: string;
  locationId: string | null;
  assetId: string | null;
  at: string; // Site-local YYYY-MM-DD, optionally with THH:mm
  scheduled: boolean;
  title: string;
  href: string;
};

function validDay(day: string) {
  return isValidDate(day) && addDays(day, 0) === day;
}

const round = (taskId: string, day: string) => `pm:${taskId}:${day}`;

/** Inclusive local dates. Pass one organization's tasks and orders, including
 * open linked orders even if the vendor has moved them outside the window. */
export function vendorVisits(tasks: readonly Task[], orders: readonly Order[], from: string, through: string): Visit[] {
  if (!validDay(from) || !validDay(through) || from > through) return [];
  const active = new Map(tasks.filter(t => t.active).map(t => [t.id, t]));
  const covered = new Set<string>();
  const visits = new Map<string, Visit>();

  for (const w of orders) {
    const task = w.pmTaskId ? active.get(w.pmTaskId) : undefined;
    const open = ACTIVE_STATUSES.includes(w.status);
    // The maintenance generator opens at most one outstanding order per task.
    // Count it before filtering by date or status to avoid recreating a moved
    // or cancelled visit as a prediction on the original day.
    if (task) {
      if (open) covered.add(round(task.id, task.nextDueDate));
      if (w.dueDate) covered.add(round(task.id, w.dueDate));
    }
    if (!open || w.approvalStatus === "pending" || w.approvalStatus === "rejected" ||
        w.vendorStatus === "declined" || w.vendorStatus === "completed") continue;

    // A generated order can have no vendor until someone manually dispatches
    // it. A standalone deadline, on the other hand, is not a vendor visit.
    const vendorId = w.vendorId ?? task?.vendorId;
    const at = w.scheduledFor || (task && (w.dueDate ?? task.nextDueDate));
    if (!vendorId || !at) continue;
    const day = at.slice(0, 10);
    if (day < from || day > through || !validDay(day) ||
        (at.length !== 10 && !/^T(?:[01]\d|2[0-3]):[0-5]\d$/.test(at.slice(10)))) continue;
    const occurrence = task ? round(task.id, day) : `wo:${w.id}`;
    if (visits.get(occurrence)?.scheduled) continue;
    visits.set(occurrence, {
      occurrence, vendorId, at, scheduled: !!w.scheduledFor, title: w.title,
      locationId: w.locationId ?? task?.locationId ?? null,
      assetId: w.assetId ?? task?.assetId ?? null,
      href: `/work-orders/${w.id}`,
    });
  }

  for (const t of active.values()) {
    if (!t.vendorId || !validDay(t.nextDueDate) || !Number.isInteger(t.intervalValue) || t.intervalValue < 1) continue;
    let day = t.nextDueDate;
    // Skip stale fixed-length rounds without losing the correct alternating
    // week. Month and year steps follow the calendar's end-of-month clamping.
    if (day < from && (t.intervalUnit === "day" || t.intervalUnit === "week")) {
      const step = t.intervalValue * (t.intervalUnit === "week" ? 7 : 1);
      day = addDays(day, Math.ceil(daysBetween(day, from) / step) * step);
    }
    while (day <= through) {
      const occurrence = round(t.id, day);
      if (day >= from && !covered.has(occurrence) && !visits.has(occurrence)) {
        visits.set(occurrence, {
          occurrence, vendorId: t.vendorId, at: day, scheduled: false, title: t.title,
          locationId: t.locationId, assetId: t.assetId, href: `/maintenance/${t.id}`,
        });
      }
      const next = addInterval(day, t.intervalValue, t.intervalUnit);
      if (next <= day) break;
      day = next;
    }
  }
  return [...visits.values()].sort((a, b) =>
    a.at.localeCompare(b.at) || a.title.localeCompare(b.title) || a.occurrence.localeCompare(b.occurrence));
}
