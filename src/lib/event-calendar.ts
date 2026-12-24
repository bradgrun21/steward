import { addDays, addInterval, daysBetween } from "./dates";

export type EventMode = "List" | "Month" | "Week";
export type CalendarRow = {
  allDay: boolean;
  hidden: boolean;
  eventKey: string;
  manual: boolean;
  id: string;
  title: string;
  campus: string;
  location: string;
  day: string;
  end: string;
  time: string;
  status: string;
  ready: boolean;
  percent: number | null;
  done: number;
  total: number;
  detail: string;
  jobs: {
    id: string;
    title: string;
    done: boolean;
    teardown: boolean;
    owner: string;
    when: string;
    shared: boolean;
  }[];
};

export function period(day: string, mode: EventMode) {
  const first = mode === "Month" ? day.slice(0, 7) + "-01" : day;
  const start = addDays(first, -new Date(first + "T12:00:00Z").getUTCDay());
  const length =
    mode === "Month"
      ? Math.ceil(daysBetween(start, addInterval(first, 1, "month")) / 7) * 7
      : 7;
  return Array.from({ length }, (_, i) => addDays(start, i));
}

export function moveDate(day: string, mode: EventMode, step: number) {
  return mode === "Month"
    ? addInterval(day, step, "month")
    : addDays(day, step * 7);
}

export function calendarGroups(rows: CalendarRow[], days: string[]) {
  const groups = new Map(days.map((day) => [day, [] as CalendarRow[]]));
  for (const row of rows) {
    if (row.hidden || row.end < days[0] || row.day > days[days.length - 1])
      continue;
    for (const day of days)
      if (row.day <= day && row.end >= day) groups.get(day)!.push(row);
  }
  return groups;
}

export function calendarLabel(day: string, opts: Intl.DateTimeFormatOptions) {
  return new Date(day + "T12:00:00Z").toLocaleDateString("en-US", {
    ...opts,
    timeZone: "UTC",
  });
}
