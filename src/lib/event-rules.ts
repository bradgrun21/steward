import type { EventTask } from "@/db/schema";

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
