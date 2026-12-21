import { daysBetween, formatDate } from "./dates";
import type { Dot } from "./areas";
export type Layer = "health" | "service" | "cleaning";
export const legends = {
  health: ["Review", "Monitor", "Maintain", "Incomplete"],
  service: ["Overdue", "Due within 30 days", "Scheduled", "No schedule"],
  cleaning: ["Overdue", "Pending", "Cleaned", "Off list", "Awaiting approval"],
};
export type Spot = {
  id: string;
  map: string;
  name: string;
  x: number;
  y: number;
  dots?: Dot[];
  tone: number;
  badge: string;
  detail: string;
  facts: string[];
  links: { label: string; href: string }[];
};
export function dueSpot(date: string | undefined, today: string) {
  if (!date) return { tone: 3, badge: "—" };
  const n = daysBetween(today, date);
  return n < 0
    ? { tone: 0, badge: Math.abs(n) + "d late" }
    : n <= 30
      ? { tone: 1, badge: n ? n + "d" : "Today" }
      : { tone: 2, badge: formatDate(date).split(",")[0] };
}
export function cleaningSpot(listed: boolean, done: boolean, approved: boolean, past: boolean) {
  if (!listed) return { tone: 3, badge: "—" };
  if (done) return { tone: 2, badge: "Done" };
  if (!approved) return { tone: 4, badge: "Review" };
  return past ? { tone: 0, badge: "Late" } : { tone: 1, badge: "Pending" };
}
