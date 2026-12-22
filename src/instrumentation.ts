// Runs once when the server starts: reads every connected thermostat account
// on a timer. This needs a server that stays running (not a serverless host).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { syncAll, SYNC_EVERY_MINUTES } = await import("@/lib/honeywell");
  const g = globalThis as unknown as { __thermostatTimer?: NodeJS.Timeout };
  if (g.__thermostatTimer) return;
  g.__thermostatTimer = setInterval(
    () => void syncAll().catch((e) => console.error("Thermostat sync failed:", e)),
    SYNC_EVERY_MINUTES * 60 * 1000,
  );
  g.__thermostatTimer.unref();
  // vendor reminders go out hourly, so "the morning of" lands early in the day
  const { sendDueReminders } = await import("@/lib/reminders");
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  const reminders = setInterval(() => void sendDueReminders(base).catch((e) => console.error("Reminders failed:", e)), 60 * 60 * 1000);
  reminders.unref();
  // a copy of every organisation's records each night, kept on the server's disk
  const { backupsIfDue } = await import("@/lib/auto-backup");
  const backup = () => void backupsIfDue().catch((e) => console.error("Automatic backup failed:", e));
  setTimeout(backup, 2 * 60 * 1000).unref();
  setInterval(backup, 60 * 60 * 1000).unref();
  // the morning brief: checked every ten minutes, sent once a day at each organisation's chosen hour
  const { briefsIfDue } = await import("@/lib/brief");
  setInterval(() => void briefsIfDue(base).catch((e) => console.error("Morning brief failed:", e)), 10 * 60 * 1000).unref();
  // the organisation's own calendar: re-read hourly, and the cleaning list sent when due
  const { eventAlerts } = await import("@/lib/event-alerts");
  setInterval(() => void eventAlerts().catch(() => console.error("Event alerts failed")), 2 * 60 * 1000).unref();
  const { refreshAsana } = await import("@/lib/asana-sync");
  setInterval(() => void refreshAsana().catch(() => console.error("Asana sync failed")), 10 * 60 * 1000).unref();
  const { cleaningIfDue } = await import("@/lib/cleaning");
  setInterval(() => void cleaningIfDue(base).catch((e) => console.error("Cleaning schedule failed:", e)), 10 * 60 * 1000).unref();
}
