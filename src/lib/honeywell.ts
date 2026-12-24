import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Integration, Organization, Thermostat } from "@/db/schema";
import { ACTIVE_STATUSES } from "./constants";
import { decrypt, encrypt } from "./secrets";
import { createWorkOrder } from "./work-orders";

// Honeywell Home (Resideo) thermostats, read-only.
//
// Set HONEYWELL_CLIENT_ID and HONEYWELL_CLIENT_SECRET from the developer app.
// The app's redirect address must be  <APP_URL>/integrations/honeywell/callback
//
// Everything that talks to Honeywell is in this file. Nothing here changes a
// set point or schedule.

const { integrations, thermostats, workOrders, organizations } = schema;

const API = (process.env.HONEYWELL_API_BASE || "https://api.honeywellhome.com").replace(/\/$/, "");

// When a reading counts as a problem.
const minutesFrom = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return process.env[name] !== undefined && Number.isFinite(n) && n >= 0 ? n : fallback;
};
export const OFFLINE_MINUTES = minutesFrom("THERMOSTAT_OFFLINE_MINUTES", 30);
export const DEVIATION_MINUTES = minutesFrom("THERMOSTAT_DEVIATION_MINUTES", 60);
const DEVIATION_TENTHS = { F: 40, C: 20 }; // 4 °F or 2 °C away from the set point
export const SYNC_EVERY_MINUTES = 5;

export function honeywellConfigured(): boolean {
  return Boolean(process.env.HONEYWELL_CLIENT_ID && process.env.HONEYWELL_CLIENT_SECRET);
}

export function redirectUri(base: string): string {
  return `${base}/integrations/honeywell/callback`;
}

export function authorizeUrl(base: string, state: string): string {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: process.env.HONEYWELL_CLIENT_ID!,
    redirect_uri: redirectUri(base),
    state,
  });
  return `${API}/oauth2/authorize?${q}`;
}

type TokenResponse = { access_token: string; refresh_token: string; expires_in: number | string };

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const basic = Buffer.from(`${process.env.HONEYWELL_CLIENT_ID}:${process.env.HONEYWELL_CLIENT_SECRET}`).toString("base64");
  const res = await fetch(`${API}/oauth2/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Honeywell sign-in failed (${res.status})`);
  const json = (await res.json()) as TokenResponse;
  if (!json.access_token || !json.refresh_token) throw new Error("Honeywell sign-in returned no token");
  return json;
}

function tokenValues(t: TokenResponse) {
  return {
    accessToken: encrypt(t.access_token),
    refreshToken: encrypt(t.refresh_token),
    // refresh a minute early
    expiresAt: new Date(Date.now() + (Number(t.expires_in) || 1800) * 1000 - 60_000),
  };
}

/** Finishes "Connect Honeywell": swaps the one-time code for tokens and stores them. */
export async function connect(orgId: string, code: string, base: string) {
  const tokens = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri(base) });
  const db = await getDb();
  const values = { ...tokenValues(tokens), lastError: null };
  await db
    .insert(integrations)
    .values({ orgId, provider: "honeywell_home", ...values })
    .onConflictDoUpdate({ target: [integrations.orgId, integrations.provider], set: values });
}

export async function disconnect(orgId: string) {
  const db = await getDb();
  await db.delete(integrations).where(and(eq(integrations.orgId, orgId), eq(integrations.provider, "honeywell_home")));
}

export async function getIntegration(orgId: string): Promise<Integration | undefined> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(integrations)
    .where(and(eq(integrations.orgId, orgId), eq(integrations.provider, "honeywell_home")));
  return row;
}

async function accessToken(integration: Integration): Promise<string> {
  if (integration.expiresAt.getTime() > Date.now()) return decrypt(integration.accessToken);
  const tokens = await tokenRequest({ grant_type: "refresh_token", refresh_token: decrypt(integration.refreshToken) });
  const db = await getDb();
  await db.update(integrations).set(tokenValues(tokens)).where(eq(integrations.id, integration.id));
  return tokens.access_token;
}

type Reading = {
  externalId: string;
  name: string;
  siteName: string | null;
  indoorTemp: number | null;
  coolSetpoint: number | null;
  heatSetpoint: number | null;
  mode: string | null;
  units: "F" | "C";
  online: boolean;
};

const tenths = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10) : null);

/* eslint-disable @typescript-eslint/no-explicit-any */
async function fetchReadings(token: string): Promise<Reading[]> {
  const res = await fetch(`${API}/v2/locations?apikey=${encodeURIComponent(process.env.HONEYWELL_CLIENT_ID!)}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Honeywell returned ${res.status} when listing thermostats`);
  const locations = (await res.json()) as any[];
  const out: Reading[] = [];
  for (const loc of Array.isArray(locations) ? locations : []) {
    for (const d of Array.isArray(loc?.devices) ? loc.devices : []) {
      if (d?.deviceClass && d.deviceClass !== "Thermostat") continue;
      if (!d?.deviceID) continue;
      out.push({
        externalId: String(d.deviceID),
        name: String(d.userDefinedDeviceName || d.name || d.deviceID).slice(0, 200),
        siteName: loc?.name ? String(loc.name).slice(0, 200) : null,
        indoorTemp: tenths(d.indoorTemperature),
        coolSetpoint: tenths(d.changeableValues?.coolSetpoint),
        heatSetpoint: tenths(d.changeableValues?.heatSetpoint),
        mode: d.changeableValues?.mode ? String(d.changeableValues.mode) : null,
        units: String(d.units || "").toLowerCase().startsWith("c") ? "C" : "F",
        online: d.isAlive !== false,
      });
    }
  }
  return out;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** How far the room is from where the thermostat is trying to hold it, in tenths; 0 if fine. */
export function deviation(t: Pick<Thermostat, "indoorTemp" | "coolSetpoint" | "heatSetpoint" | "mode">): number {
  if (t.indoorTemp === null) return 0;
  const mode = (t.mode ?? "").toLowerCase();
  const tooWarm = t.coolSetpoint !== null && (mode === "cool" || mode === "auto") ? t.indoorTemp - t.coolSetpoint : 0;
  const tooCold = t.heatSetpoint !== null && (mode === "heat" || mode === "auto") ? t.heatSetpoint - t.indoorTemp : 0;
  return Math.max(tooWarm, tooCold, 0);
}

export const degrees = (v: number | null, units: string) => (v === null ? "—" : `${(v / 10).toFixed(v % 10 ? 1 : 0)}°${units}`);

/** Pulls the latest readings for one organisation and opens work orders for problems. */
export async function syncOrg(org: Organization, base?: string): Promise<{ count: number; opened: number }> {
  const db = await getDb();
  const integration = await getIntegration(org.id);
  if (!integration) return { count: 0, opened: 0 };
  let readings: Reading[];
  try {
    readings = await fetchReadings(await accessToken(integration));
  } catch (e) {
    await db
      .update(integrations)
      .set({ lastError: (e as Error).message.slice(0, 300), lastSyncAt: new Date() })
      .where(eq(integrations.id, integration.id));
    throw e;
  }
  const now = new Date();
  const existing = new Map(
    (await db.select().from(thermostats).where(eq(thermostats.orgId, org.id))).map((t) => [t.externalId, t]),
  );
  let opened = 0;
  for (const r of readings) {
    const prev = existing.get(r.externalId);
    const off = deviation(r) >= DEVIATION_TENTHS[r.units];
    const values = {
      ...r,
      lastSeenAt: now,
      offlineSince: r.online ? null : (prev?.offlineSince ?? now),
      deviationSince: r.online && off ? (prev?.deviationSince ?? now) : null,
    };
    const [t] = prev
      ? await db.update(thermostats).set(values).where(eq(thermostats.id, prev.id)).returning()
      : await db.insert(thermostats).values({ ...values, orgId: org.id }).returning();
    if (!t.monitored) continue;

    const minutes = (since: Date) => (now.getTime() - since.getTime()) / 60000;
    let problem: { title: string; description: string } | null = null;
    if (t.offlineSince && minutes(t.offlineSince) >= OFFLINE_MINUTES) {
      problem = {
        title: `Thermostat offline: ${t.name}`,
        description: `The thermostat stopped reporting. Check its power, Wi-Fi and the unit's breaker.`,
      };
    } else if (t.deviationSince && minutes(t.deviationSince) >= DEVIATION_MINUTES) {
      const target = t.indoorTemp! > (t.coolSetpoint ?? Infinity) ? t.coolSetpoint : t.heatSetpoint;
      problem = {
        title: `Not holding temperature: ${t.name}`,
        description: `The room has read ${degrees(t.indoorTemp, t.units)} against a set point of ${degrees(target, t.units)} for over ${DEVIATION_MINUTES} minutes (mode: ${t.mode ?? "unknown"}).`,
      };
    }
    if (!problem) continue;
    // One open work order per thermostat at a time.
    const [open] = await db
      .select({ id: workOrders.id })
      .from(workOrders)
      .where(and(eq(workOrders.orgId, org.id), eq(workOrders.thermostatId, t.id), inArray(workOrders.status, ACTIVE_STATUSES)))
      .limit(1);
    if (open) continue;
    await createWorkOrder({
      orgId: org.id,
      ...problem,
      priority: "high",
      source: "monitor",
      thermostatId: t.id,
      assetId: t.assetId,
      category: "HVAC",
      base,
    });
    opened++;
  }
  await db.update(integrations).set({ lastSyncAt: now, lastError: null }).where(eq(integrations.id, integration.id));
  return { count: readings.length, opened };
}

/** Background job: every connected organisation. Errors are recorded per organisation. */
export async function syncAll(): Promise<string[]> {
  if (!honeywellConfigured()) return [];
  const problems: string[] = [];
  const db = await getDb();
  const rows = await db
    .select({ org: organizations })
    .from(integrations)
    .innerJoin(organizations, eq(organizations.id, integrations.orgId))
    .where(eq(integrations.provider, "honeywell_home"));
  const base = process.env.APP_URL?.replace(/\/$/, "");
  for (const { org } of rows) {
    try {
      await syncOrg(org, base);
    } catch (e) {
      console.error(`Thermostat sync failed for ${org.slug}:`, (e as Error).message);
      problems.push(`${org.name}: ${(e as Error).message}`);
    }
  }
  return problems;
}
