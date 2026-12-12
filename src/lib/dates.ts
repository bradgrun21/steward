import type { IntervalUnit } from "./constants";

// Dates without a time are handled as "YYYY-MM-DD" strings so they never
// shift across time zones.

export function todayIn(timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "UTC" }).format(new Date());
  }
}

function parse(d: string): Date {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

function fmt(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(d: string, n: number): string {
  const x = parse(d);
  x.setUTCDate(x.getUTCDate() + n);
  return fmt(x);
}

export function addInterval(d: string, value: number, unit: IntervalUnit): string {
  if (unit === "day") return addDays(d, value);
  if (unit === "week") return addDays(d, value * 7);
  const x = parse(d);
  const day = x.getUTCDate();
  const months = unit === "month" ? value : value * 12;
  x.setUTCDate(1);
  x.setUTCMonth(x.getUTCMonth() + months);
  // clamp (Jan 31 + 1 month = Feb 28/29)
  const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(day, last));
  return fmt(x);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parse(to).getTime() - parse(from).getTime()) / 86400000);
}

export function formatDate(d: string | null | undefined): string {
  if (!d) return "—";
  return parse(d).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatDateTime(d: Date, timezone: string): string {
  return d.toLocaleString("en-US", {
    timeZone: timezone,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function dueLabel(due: string, today: string): string {
  const n = daysBetween(today, due);
  if (n === 0) return "Due today";
  if (n === 1) return "Due tomorrow";
  if (n > 1) return `Due in ${n} days`;
  if (n === -1) return "1 day overdue";
  return `${-n} days overdue`;
}

export function describeInterval(value: number, unit: IntervalUnit): string {
  return value === 1 ? `Every ${unit}` : `Every ${value} ${unit}s`;
}

export function isValidDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parse(s).getTime());
}

/** "2027-01-14" or "2027-01-14T09:30" → "Jan 14, 2027 at 9:30 AM". */
export function formatSchedule(s: string): string {
  const [d, t] = s.split("T");
  if (!t) return formatDate(d);
  const [h, m] = t.split(":").map(Number);
  return `${formatDate(d)} at ${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
