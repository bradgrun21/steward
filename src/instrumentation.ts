// Runs once when the server starts: every automatic job, on a timer. This
// needs a server that stays running (not a serverless host). Each run goes
// through runJob, which records how it went and emails when something fails.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const g = globalThis as unknown as { __stewardTimers?: boolean };
  if (g.__stewardTimers) return;
  g.__stewardTimers = true;

  const { runJob, recordJob, checkQuietJobs } = await import("@/lib/jobs");
  const { syncAll, SYNC_EVERY_MINUTES } = await import("@/lib/honeywell");
  const { sendDueReminders } = await import("@/lib/reminders");
  const { backupsIfDue } = await import("@/lib/auto-backup");
  const { offsiteAll, offsiteStarted } = await import("@/lib/offsite");
  const { briefsIfDue } = await import("@/lib/brief");
  const { eventAlerts } = await import("@/lib/event-alerts");
  const { refreshAsana } = await import("@/lib/asana-sync");
  const { cleaningIfDue } = await import("@/lib/cleaning");
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  const every = (minutes: number, run: () => Promise<void>) => void setInterval(() => void run(), minutes * 60 * 1000).unref();

  every(SYNC_EVERY_MINUTES, () => runJob("thermostats", syncAll));
  // hourly, so "the morning of" lands early in the day
  every(60, () =>
    runJob("reminders", async () => {
      const problems: string[] = [];
      await sendDueReminders(base, undefined, problems);
      return problems;
    }),
  );
  // a copy of every organisation's records each night on the server's disk,
  // then that copy and any new photos and documents to storage somewhere else.
  // With that storage on, the day's copy is remade each hour before it goes.
  const backup = async () => {
    await runJob("backup", () => backupsIfDue(offsiteStarted()));
    if (offsiteStarted()) await runJob("offsite", offsiteAll);
  };
  setTimeout(() => void backup(), 2 * 60 * 1000).unref();
  every(60, backup);
  // checked every ten minutes, sent once a day at each organisation's chosen hour
  every(10, () => runJob("brief", () => briefsIfDue(base)));
  every(2, () => runJob("events", eventAlerts));
  every(10, () => runJob("asana", refreshAsana));
  // the organisation's own calendar: re-read hourly, and the cleaning list sent when due
  every(10, () =>
    runJob("cleaning", async () => {
      const { calendar, sending } = await cleaningIfDue(base);
      await recordJob("calendar", calendar);
      return sending;
    }),
  );
  every(30, () => checkQuietJobs().catch((e) => console.error("Job check failed:", e)));
}
