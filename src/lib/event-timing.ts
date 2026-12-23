import { z } from "zod";
import type { CalendarEventRow, EventTask } from "@/db/schema";

export const defaults = [
  { key: "air", title: "Set AC for the event", minutes: 120, teardown: false },
  { key: "furniture", title: "Arrange tables and chairs", minutes: 90, teardown: false },
  { key: "drinks", title: "Prepare coffee and water", minutes: 45, teardown: false },
  { key: "doors", title: "Unlock event entrances", minutes: 30, teardown: false },
  { key: "reset", title: "Take down furniture and reset room", minutes: 15, teardown: true },
  { key: "clean", title: "Clean room and empty trash", minutes: 30, teardown: true },
  { key: "lock", title: "Check rooms and lock up", minutes: 45, teardown: true }
];
export const stepsInput = z.array(z.object({
  key: z.string(), title: z.string().trim().min(1).max(200), minutes: z.number().int().min(0).max(1440),
  teardown: z.boolean(), owner: z.uuid().nullable()
}).refine(s => defaults.some(d => d.key === s.key && d.teardown === s.teardown))).min(1).max(defaults.length)
  .refine(rows => new Set(rows.map(s => s.key)).size === rows.length);
export type Step = z.infer<typeof stepsInput>[number];

type Times = Pick<CalendarEventRow, "startsAt" | "endsAt">;
export function dueTime(e: Times, teardown: boolean, minutes: number) {
  return new Date(teardown ? +e.endsAt + minutes * 60000 : +e.startsAt - minutes * 60000);
}
export function taskTime(e: Times, task: Pick<EventTask, "relativeMinutes" | "teardown">) {
  return task.relativeMinutes == null ? null : dueTime(e, task.teardown, task.relativeMinutes);
}
export function summary(jobs: Pick<EventTask, "title" | "teardown" | "done" | "assignedToId">[], issues: string[], ended: boolean) {
  const setup = jobs.filter(t => !t.teardown);
  const open = setup.filter(t => !t.done);
  const reset = jobs.filter(t => t.teardown && !t.done);
  const phase = ended && reset.length ? reset : open;
  const unassigned = phase.filter(t => !t.assignedToId).length;
  const done = setup.length - open.length;
  const percent = setup.length ? Math.floor(100 * done / setup.length) : null;
  const status = issues[0] || (open.length ? open.length + " setup open" : ended && reset.length ? reset.length + " reset open" : !setup.length ? "Unreviewed" : jobs.some(j => j.teardown) && !reset.length ? "Complete" : "Ready");
  const ready = status === "Ready" || status === "Complete";
  const details = [...issues.slice(1), phase[0]?.title, unassigned ? unassigned + " unassigned" : "", !setup.length ? "Confirm setup needs" : "", !ended && reset.length ? reset.length + " teardown" : ""].filter(Boolean);
  return { percent, status, ready, detail: details.join(" · "), done, total: setup.length };
}

export function eventProgress(e: CalendarEventRow, jobs: EventTask[], issues: string[], now = new Date()) {
  const sorted = [...jobs].sort((a, b) => (taskTime(e, a)?.getTime() ?? Infinity) - (taskTime(e, b)?.getTime() ?? Infinity));
  const late = sorted.filter(t => !t.done && (taskTime(e, t)?.getTime() ?? Infinity) < +now);
  return summary(sorted, late.length ? [...issues, late.length + " overdue"] : issues, e.endsAt <= now);
}
