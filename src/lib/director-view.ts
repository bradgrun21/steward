import type { DayItem } from "./my-day";
import { addDays } from "./dates";
import type { TabKey } from "./tabs";

export type Person = { id: string; name: string; hidden: TabKey[] };
export function screen(job: DayItem): TabKey {
  return job.kind === "event"
    ? "calendar"
    : job.kind === "order"
      ? "work-orders"
      : job.compliance
        ? "compliance"
        : "maintenance";
}
export function workload(items: DayItem[], people: Person[], today: string, range: string) {
  const last = range === "Today" ? today : range === "7 days" ? addDays(today, 6) : "9999-12-31";
  const members = people.map((person) => ({ ...person, jobs: [] as DayItem[], late: 0 }));
  const owners = new Map(members.map((person) => [person.id, person]));
  const unassigned: DayItem[] = [],
    external: DayItem[] = [],
    overdue: DayItem[] = [],
    approval: DayItem[] = [];
  const jobs = items.filter((j) => !j.day || j.day <= last);
  for (const job of jobs) {
    const member = job.owner && owners.get(job.owner);
    if (member && !member.hidden.includes(screen(job))) {
      member.jobs.push(job);
      if (job.late) member.late++;
    } else if (job.external) external.push(job);
    else unassigned.push(job);
    if (job.late) overdue.push(job);
    if (job.approval) approval.push(job);
  }
  members.sort((a, b) => b.jobs.length - a.jobs.length || a.name.localeCompare(b.name));
  return { jobs, members, overdue, approval, unassigned, external, last };
}
