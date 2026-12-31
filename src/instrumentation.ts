import { eventsEnabled } from "@/lib/events-switch";
import { automaticVendorSends } from "@/lib/vendor-switch";

// Start timers on a long-running Node server. Organization jobs use runJob
// for shared status and failure emails. Private scans have their own status.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const g = globalThis as unknown as { __stewardTimers?: boolean };
  if (g.__stewardTimers) return;
  g.__stewardTimers = true;

  const { runJob, recordJob, checkQuietJobs } = await import("@/lib/jobs");
  const { syncAll, SYNC_EVERY_MINUTES } = await import("@/lib/honeywell");
  const { backupsIfDue } = await import("@/lib/auto-backup");
  const { offsiteAll, offsiteStarted } = await import("@/lib/offsite");
  const { briefsIfDue } = await import("@/lib/brief");
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  const every = (minutes: number, run: () => Promise<void>) => void setInterval(() => void run(), minutes * 60 * 1000).unref();

  const { inboundConfigured } = await import("@/lib/inbound");
  if (inboundConfigured() && process.env.NEXT_PHASE !== "phase-production-build") {
    const { processWaitingInvoices } = await import("@/lib/invoice-intake");
    every(1, () => processWaitingInvoices());
  }

  if (process.env.NODE_ENV === "production" && process.env.RENDER === "true" && process.env.NEXT_PHASE !== "phase-production-build") {
    // The delivery batch stays fixed for this deployment. Stop polling once
    // installed, but retry if the database or owner binding isn't ready yet.
    if (process.env.STEWARD_RGV_MARKET) {
      const markets = async () => {
        try {
          const { getDb } = await import("@/db");
          const { syncMarkets } = await import("@/lib/rgv-store");
          const stats = await syncMarkets(await getDb());
          if (stats) {
            console.info("Private market research", JSON.stringify(stats));
            return;
          }
        } catch {
          console.error("Private market research could not sync.");
        }
        setTimeout(() => void markets(), 10 * 60_000).unref();
      };
      setTimeout(() => void markets(), 12_000).unref();
    }

    let rentStarted = false;
    const scanRent = async () => {
      try {
        const { getDb } = await import("@/db");
        const { runRentScan } = await import("@/lib/rent-store");
        const stats = await runRentScan(await getDb(), !rentStarted);
        if (stats) {
          rentStarted = true;
          console.info("Private rank and rent scan", JSON.stringify(stats));
        }
      } catch {
        console.error("Private rank and rent scan failed. Retrying on the next check.");
      }
    };
    setTimeout(() => void scanRent(), 24_000).unref();
    every(30, scanRent);

    const scan = async () => {
      try {
        const { getDb } = await import("@/db");
        const { runDiscovery } = await import("@/lib/owner-discovery");
        await runDiscovery(await getDb());
      } catch {
        console.error("Private scan could not run.");
      }
    };
    setTimeout(() => void scan(), 15000).unref();
    every(10, scan);

    const contacts = async () => {
      try {
        const { getDb } = await import("@/db");
        const { runContactResearch } = await import("@/lib/owner-enrichment");
        const db = await getDb();
        await runContactResearch(db);
      } catch {
        console.error("Private contact research could not run.");
      }
    };
    setTimeout(() => void contacts(), 30000).unref();
    every(3, contacts);

    let ranksStarted = false;
    const ranks = async () => {
      try {
        const { getDb } = await import("@/db");
        const { syncOwnerRanks } = await import("@/lib/owner-rank-job");
        const stats = await syncOwnerRanks(await getDb());
        if (stats && (!ranksStarted || stats.imported)) {
          console.info("Private Google rankings", JSON.stringify(stats));
          ranksStarted = true;
        }
      } catch {
        console.error("Private Google rankings could not sync.");
      }
    };
    setTimeout(() => void ranks(), 20000).unref();
    every(10, ranks);
  }

  every(SYNC_EVERY_MINUTES, () => runJob("thermostats", syncAll));
  if (automaticVendorSends) {
    const { sendDueReminders } = await import("@/lib/reminders");
    // hourly, so "the morning of" lands early in the day
    every(60, () =>
      runJob("reminders", async () => {
        const problems: string[] = [];
        await sendDueReminders(base, undefined, problems);
        return problems;
      }),
    );
  }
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
  if (eventsEnabled) {
    const { eventAlerts } = await import("@/lib/event-alerts");
    const { refreshAsana } = await import("@/lib/asana-sync");
    const { cleaningIfDue } = await import("@/lib/cleaning");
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
  }
  every(30, () => checkQuietJobs().catch((e) => console.error("Job check failed:", e)));
}
