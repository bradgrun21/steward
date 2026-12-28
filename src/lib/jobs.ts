import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { JobRun } from "@/db/schema";
import { APP_NAME } from "./constants";
import { JOBS, jobFor, problemText, quietLimit, shouldAlert, type JobKey } from "./job-rules";
import { sendEmail } from "./notify";
import { offsiteStarted } from "./offsite";

// Every automatic job reports here after each run. A job that fails, or stops
// running, is emailed to the site administrator and shown in Settings.

const { jobRuns, users } = schema;

const running = new Set<JobKey>();
const started = new Date();

/** Runs a job and records how it went. `fn` returns what went wrong, or throws. */
export async function runJob(key: JobKey, fn: () => Promise<string[] | void>): Promise<void> {
  if (!jobFor(key) || running.has(key)) return; // disabled or the last round is still going
  running.add(key);
  try {
    let problems: string[];
    try {
      problems = (await fn()) ?? [];
    } catch (e) {
      console.error(`${key} failed:`, e);
      problems = [e instanceof Error ? e.message : String(e)];
    }
    await recordJob(key, problems);
  } catch (e) {
    // nothing is left to write to but the log
    console.error(`Couldn't record how ${key} went:`, e);
  } finally {
    running.delete(key);
  }
}

export async function recordJob(key: JobKey, problems: string[], now = new Date(), ran = true): Promise<void> {
  const job = jobFor(key);
  if (!job) return;
  const db = await getDb();
  const [before] = await db.select().from(jobRuns).where(eq(jobRuns.job, key));
  const set = (v: Partial<JobRun>) => db.insert(jobRuns).values({ job: key, ...v }).onConflictDoUpdate({ target: jobRuns.job, set: v });
  if (!problems.length) {
    await set({ lastRunAt: now, lastOkAt: now, failingSince: null, alertedAt: null });
    if (before?.failingSince && before.alertedAt && !job.once)
      await tell(`Working again: ${job.label}`, `${job.label} is working again. Nothing more to do.`);
    return;
  }
  const text = problemText(problems);
  const alert = shouldAlert(job, before, text, now);
  await set({ ...(ran ? { lastRunAt: now } : {}), failingSince: before?.failingSince ?? now, lastError: text, lastErrorAt: now });
  if (!alert) return;
  const next = job.once
    ? "This was meant to go out once and won't be sent again by itself. If it still matters, send it by hand."
    : "It keeps trying by itself. You'll get one more email when it works again, or a reminder tomorrow if it doesn't.";
  // marked only when the email really went, so an email outage doesn't swallow the warning
  if (await tell(`Needs a look: ${job.label}`, `${text}\n\n${next}`)) await set({ alertedAt: now });
}

/** Emails whoever runs the whole site. */
async function tell(subject: string, text: string): Promise<boolean> {
  const db = await getDb();
  const admins = await db.select({ email: users.email }).from(users).where(and(eq(users.siteAdmin, true), eq(users.active, true)));
  const named = process.env.SITE_ADMIN_EMAIL?.trim().toLowerCase();
  const to = [...new Set([...admins.map((a) => a.email), ...(named ? [named] : [])])];
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  return sendEmail({ to, subject: `${APP_NAME}: ${subject}`, text: `${text}${base ? `\n\nHow every automatic job is doing:\n${base}/settings#jobs` : ""}\n` });
}

const tracked = () => JOBS.filter((j) => j.key !== "offsite" || offsiteStarted());

/** Looks for jobs that have gone quiet: a stuck job never gets to report its own failure. */
export async function checkQuietJobs(now = new Date(), since = started): Promise<void> {
  const db = await getDb();
  const rows = new Map((await db.select().from(jobRuns)).map((r) => [r.job, r]));
  for (const job of tracked()) {
    const last = Math.max(since.getTime(), rows.get(job.key)?.lastRunAt?.getTime() ?? 0);
    if (now.getTime() - last > quietLimit(job) * 60_000)
      await recordJob(job.key, ["It has stopped running. Restarting the site usually fixes this."], now, false);
  }
}

/** A problem worth still showing after the job has run again. */
export const isRecent = (at: Date) => Date.now() - at.getTime() < 7 * 24 * 60 * 60_000;

/** Labels of the jobs the site administrator should look at now, including one-time sends that were missed in the last day. */
export async function jobsToCheck(): Promise<string[]> {
  return (await jobStatuses())
    .filter((j) => j.failingSince || (jobFor(j.job)?.once && j.lastErrorAt && Date.now() - j.lastErrorAt.getTime() < 24 * 60 * 60_000))
    .map((j) => j.label);
}

export type JobStatus = JobRun & { label: string };

/** Every job with how it last went, for Settings. */
export async function jobStatuses(): Promise<JobStatus[]> {
  const db = await getDb();
  const rows = new Map((await db.select().from(jobRuns)).map((r) => [r.job, r]));
  const none = { lastRunAt: null, lastOkAt: null, failingSince: null, lastError: null, lastErrorAt: null, alertedAt: null };
  return tracked().map((j) => ({ ...(rows.get(j.key) ?? { job: j.key, ...none }), label: j.label }));
}
