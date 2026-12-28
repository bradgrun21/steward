import { randomUUID } from "node:crypto";
import { addDays, isValidDate } from "./dates";

export type WindowHours = "closed" | { open: string; close: string };
export type OfficeChange = {
  id: string; site: string; from: string; through: string; hours: WindowHours; note: string;
};
export type Week = (WindowHours | null)[];
export type OfficeHours = {
  // Empty site = client default. A null weekday inherits that default.
  weeks: Record<string, Week>;
  changes: OfficeChange[];
  // A permanent change also merits a one-time check of imminent untimed visits.
  reviewThrough: Record<string, (string | null)[]>;
};

export const emptyHours = (): OfficeHours => ({ weeks: {}, changes: [], reviewThrough: {} });
export const blankWeek = (): Week => Array(7).fill(null);
export const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function timeLabel(time: string) {
  const h = Number(time.slice(0, 2));
  return `${h % 12 || 12}:${time.slice(3)} ${h < 12 ? "AM" : "PM"}`;
}

export function hoursLabel(hours: WindowHours) {
  return hours === "closed" ? "Closed" : `${timeLabel(hours.open)} – ${timeLabel(hours.close)}`;
}

const asText = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const isTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const validDay = (d: string) => isValidDate(d) && addDays(d, 0) === d;
const same = (a: WindowHours | null, b: WindowHours | null) =>
  !a || !b ? a === b : hoursLabel(a) === hoursLabel(b);

function parseHours(fd: FormData, suffix = ""): WindowHours | null | undefined {
  const mode = asText(fd, "mode" + suffix);
  if (mode === "closed") return "closed";
  if (mode === "unset" && suffix) return null;
  const open = asText(fd, "open" + suffix), close = asText(fd, "close" + suffix);
  if (mode === "open" && isTime(open) && isTime(close) && open < close) return { open, close };
}

export function editHours(current: OfficeHours, fd: FormData, sites: string[], today: string):
  { value: OfficeHours } | { error: string } {
  const action = asText(fd, "action"), site = asText(fd, "site"), id = asText(fd, "id");
  const existing = current.changes.find(c => c.id === id);
  if (action === "remove") {
    if (!existing) return { error: "That change is no longer on the calendar." };
    return { value: { ...current, changes: current.changes.filter(c => c.id !== id) } };
  }
  if (typeof fd.get("site") !== "string" || (site && !sites.includes(site)))
    return { error: "Choose a building in this workspace or all buildings." };

  if (action === "week") {
    const week: Week = [], review = [...(current.reviewThrough[site] ?? Array(7).fill(null))];
    for (let i = 0; i < 7; i++) {
      const hours = parseHours(fd, String(i));
      if (hours === undefined) return { error: `Check ${dayNames[i]}. Closing time must be after opening time.` };
      const old = current.weeks[site]?.[i] ?? null;
      if (!same(old, hours)) {
        const before = old ?? current.weeks[""]?.[i];
        review[i] = before ? addDays(today, 29) : null;
      }
      week.push(hours);
    }
    return { value: { ...current, weeks: { ...current.weeks, [site]: week },
      reviewThrough: { ...current.reviewThrough, [site]: review } } };
  }

  if (action !== "change" || (id && !existing)) return { error: "Refresh the office hours and try again." };
  const from = asText(fd, "from"), through = asText(fd, "through") || from;
  if (!validDay(from) || !validDay(through) || through < from || through < today || through > addDays(today, 365))
    return { error: "Check the date range. Choose an end date from today through the next year." };
  const hours = parseHours(fd);
  if (!hours) return { error: "Choose closed or enter an opening time before the closing time." };
  const note = asText(fd, "note");
  if (note.length > 100) return { error: "Use up to 100 characters for the note." };
  const changes = current.changes.filter(c => c.id !== id && c.through >= today);
  if (changes.some(c => c.site === site && c.from <= through && from <= c.through))
    return { error: "These dates overlap another change for the same building selection. Edit that change first." };
  changes.push({ id: id || randomUUID(), site, from, through, hours, note });
  changes.sort((a,b) => a.from.localeCompare(b.from));
  return { value: { ...current, changes } };
}

export type HoursIssue = {
  hours: WindowHours; change?: OfficeChange; reason: "closed" | "outside" | "verify" | "location";
};

// A dated rule beats a regular week. Within each level, building beats client.
// Date-only work is never treated as an appointment at midnight.
export function hoursIssue(settings: OfficeHours, site: string, at: string): HoursIssue | null {
  const [day, time] = at.split("T");
  const weekday = new Date(day + "T00:00:00Z").getUTCDay();
  const applies = (c: OfficeChange) => c.from <= day && day <= c.through;
  const change = (site && settings.changes.find(c => c.site === site && applies(c))) ||
    settings.changes.find(c => !c.site && applies(c));
  const weekly = settings.weeks[site]?.[weekday] ?? settings.weeks[""]?.[weekday];
  const hours = change?.hours ?? weekly;
  if (!hours) return null;
  if (hours === "closed") return { hours, change, reason: "closed" };
  if (time) return time < hours.open || time >= hours.close ? { hours, change, reason: "outside" } : null;
  const changed = (settings.reviewThrough[site]?.[weekday] ?? "") >= day ||
    (!settings.weeks[site]?.[weekday] && (settings.reviewThrough[""]?.[weekday] ?? "") >= day);
  if (change || changed) return { hours, change, reason: "verify" };
  return null;
}
