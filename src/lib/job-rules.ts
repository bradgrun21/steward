import { eventsEnabled } from "./events-switch";
import { automaticVendorSends } from "./vendor-switch";

// Which automatic jobs exist and when someone should be told about them.
// Kept free of the database so it can be checked on its own.

export type JobKey = "backup" | "offsite" | "reminders" | "brief" | "calendar" | "cleaning" | "events" | "asana" | "thermostats";

type Job = {
  key: JobKey;
  enabled?: boolean;
  label: string;
  /** minutes between runs */
  every: number;
  /** minutes of failing in a row before an email goes out: jobs that try again by themselves get a chance to */
  patience: number;
  /** something that was meant to go out once and didn't; it is not sent again by itself */
  once?: boolean;
};

const allJobs: Job[] = [
  { key: "backup", label: "Nightly copy of records", every: 60, patience: 0 },
  { key: "offsite", label: "Copy to off-server storage", every: 60, patience: 110 },
  { key: "reminders", enabled: automaticVendorSends, label: "Vendor reminders", every: 60, patience: 0, once: true },
  { key: "brief", label: "Morning brief", every: 10, patience: 0, once: true },
  { key: "cleaning", enabled: eventsEnabled, label: "Cleaning lists", every: 10, patience: 0, once: true },
  { key: "calendar", enabled: eventsEnabled, label: "Reading the calendar", every: 10, patience: 180 },
  { key: "events", enabled: eventsEnabled, label: "Event text alerts", every: 2, patience: 30 },
  { key: "asana", enabled: eventsEnabled, label: "Asana", every: 10, patience: 180 },
  { key: "thermostats", label: "Thermostats", every: 5, patience: 180 },
];

export const JOBS = allJobs.filter((j) => j.enabled !== false);
export const jobFor = (key: string) => JOBS.find((j) => j.key === key);

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** Problems as one readable text. Links are taken out: calendar and vendor links work for whoever holds them. */
export function problemText(problems: string[]): string {
  return problems
    .slice(0, 10)
    .map((p) => p.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "(link)").replace(/\s+/g, " ").trim().slice(0, 300))
    .concat(problems.length > 10 ? [`and ${problems.length - 10} more`] : [])
    .join("\n");
}

type State = { failingSince: Date | null; lastError: string | null; alertedAt: Date | null };

/** Whether this failure should be emailed now. */
export function shouldAlert(job: Pick<Job, "patience" | "once">, before: State | undefined, text: string, now: Date): boolean {
  const since = before?.failingSince ?? now;
  if (now.getTime() - since.getTime() < job.patience * MIN) return false;
  if (!before?.alertedAt) return true;
  if (now.getTime() - before.alertedAt.getTime() >= DAY) return true;
  // a different message that didn't go out is news; the same trouble again isn't
  return !!job.once && before.lastError !== text;
}

/** Minutes without a run before a job counts as stopped. A first off-server copy can take hours. */
export const quietLimit = (job: Pick<Job, "key" | "every">) => (job.key === "offsite" ? 12 * 60 : Math.max(60, job.every * 3));
