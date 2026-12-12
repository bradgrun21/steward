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
}
