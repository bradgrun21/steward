import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { disconnectHoneywell, syncNow, updateThermostat } from "@/app/actions/thermostats";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Empty, PageHeader, buttonClass, inputClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { formatDateTime } from "@/lib/dates";
import {
  DEVIATION_MINUTES,
  OFFLINE_MINUTES,
  SYNC_EVERY_MINUTES,
  degrees,
  deviation,
  getIntegration,
  honeywellConfigured,
  redirectUri,
} from "@/lib/honeywell";
import { assetOptions } from "@/lib/queries";

export const metadata = { title: "Thermostats" };

const ERRORS: Record<string, string> = {
  denied: "Honeywell access wasn't approved, or the approval expired. Try connecting again.",
  failed: "Honeywell didn't accept the connection. Check the client ID, secret and redirect address.",
  "not-allowed": "Only an admin can connect Honeywell.",
};

export default async function ThermostatsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { org, user } = await requireTab("thermostats");
  const admin = user.role === "admin";
  const db = await getDb();
  const [integration, rows, units, sp] = await Promise.all([
    getIntegration(org.id),
    db.select().from(schema.thermostats).where(eq(schema.thermostats.orgId, org.id)).orderBy(asc(schema.thermostats.siteName), asc(schema.thermostats.name)),
    assetOptions(org.id),
    searchParams,
  ]);
  const error = sp.error ? ERRORS[sp.error] : undefined;
  const unmapped = rows.filter((t) => !t.assetId).length;

  return (
    <>
      <PageHeader
        title="Thermostats"
        subtitle={
          integration
            ? `Honeywell connected · read-only · checked every ${SYNC_EVERY_MINUTES} minutes${
                integration.lastSyncAt ? ` · last read ${formatDateTime(integration.lastSyncAt, org.timezone)}` : ""
              }`
            : "Live readings from your Honeywell thermostats."
        }
        action={
          integration ? (
            <ActionForm action={syncNow} className="flex flex-col items-end">
              <Submit variant="secondary">Read now</Submit>
            </ActionForm>
          ) : undefined
        }
      />
      {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">{error}</p>}
      {integration?.lastError && (
        <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          The last read failed: {integration.lastError}
        </p>
      )}

      {!integration && (
        <Card className="p-5">
          {honeywellConfigured() ? (
            admin ? (
              <>
                <p className="text-sm text-slate-700">
                  You&apos;ll sign in to Honeywell and approve access. Steward only reads temperatures, set points and
                  online status. It cannot change a thermostat.
                </p>
                <a href="/integrations/honeywell/connect" className={`${buttonClass} mt-4`}>Connect Honeywell</a>
              </>
            ) : (
              <p className="text-sm text-slate-700">Ask an admin to connect the Honeywell account.</p>
            )
          ) : (
            <div className="space-y-2 text-sm text-slate-700">
              <p className="font-semibold text-slate-900">Honeywell isn&apos;t set up on this server yet.</p>
              <p>In your Honeywell developer app, set the redirect address to:</p>
              <p className="break-all rounded-lg bg-slate-100 px-3 py-2 font-mono text-xs">{redirectUri(await baseUrl())}</p>
              <p>
                Then set <code className="font-mono text-xs">HONEYWELL_CLIENT_ID</code> and{" "}
                <code className="font-mono text-xs">HONEYWELL_CLIENT_SECRET</code> on the server and restart it.
              </p>
            </div>
          )}
        </Card>
      )}

      {integration && rows.length === 0 && <Empty title="No thermostats found on that Honeywell account" />}

      {rows.length > 0 && (
        <>
          {unmapped > 0 && (
            <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {unmapped} thermostat{unmapped === 1 ? " isn't" : "s aren't"} matched to an AC unit yet. Match them so problems open a work
              order against the right equipment.
            </p>
          )}
          <Card className="divide-y divide-slate-100">
            {rows.map((t) => {
              const off = deviation(t);
              const warn = !t.online || t.deviationSince !== null;
              return (
                <div key={t.id} className="grid gap-3 px-4 py-3 sm:grid-cols-[1fr_auto] sm:items-center">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900">
                      <span className={`mr-2 inline-block h-2.5 w-2.5 rounded-full ${warn ? "bg-red-500" : "bg-emerald-500"}`} aria-hidden />
                      {t.name}
                      {t.siteName && <span className="ml-2 text-sm font-normal text-slate-500">{t.siteName}</span>}
                    </p>
                    <p className={`mt-0.5 text-sm ${warn ? "font-medium text-red-700" : "text-slate-600"}`}>
                      {!t.online
                        ? "Offline"
                        : `${degrees(t.indoorTemp, t.units)} now · ${t.mode ?? "mode unknown"}${
                            t.mode?.toLowerCase() === "heat"
                              ? ` to ${degrees(t.heatSetpoint, t.units)}`
                              : t.mode?.toLowerCase() === "off"
                                ? ""
                                : ` to ${degrees(t.coolSetpoint, t.units)}`
                          }${t.deviationSince ? ` · ${(off / 10).toFixed(0)}° off since ${formatDateTime(t.deviationSince, org.timezone)}` : ""}`}
                    </p>
                  </div>
                  <ActionForm key={`${t.assetId}|${t.monitored}`} action={updateThermostat.bind(null, t.id)} className="sm:text-right">
                    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                      <select name="assetId" defaultValue={t.assetId ?? ""} aria-label={`AC unit for ${t.name}`} className={`${inputClass} sm:w-56`}>
                        <option value="">No AC unit matched</option>
                        {units.map((a) => (
                          <option key={a.id} value={a.id}>{a.name}</option>
                        ))}
                      </select>
                      <label className="flex items-center gap-1.5 text-sm text-slate-700">
                        <input type="checkbox" name="monitored" defaultChecked={t.monitored} className="h-4 w-4 rounded border-slate-300" />
                        Alerts
                      </label>
                      <Submit variant="secondary">Save</Submit>
                    </div>
                  </ActionForm>
                </div>
              );
            })}
          </Card>
          <p className="mt-3 text-xs text-slate-500">
            A work order opens when a thermostat is offline for {OFFLINE_MINUTES} minutes, or a room stays 4°F (2°C) or more
            from its set point for {DEVIATION_MINUTES} minutes. Only one is open per thermostat at a time.{" "}
            <Link href="/work-orders" className="font-medium text-brand hover:underline">View work orders</Link>
          </p>
          {admin && integration && (
            <ActionForm action={disconnectHoneywell} className="mt-6">
              <Submit variant="link-danger" confirm="Disconnect Honeywell? Readings will stop updating.">Disconnect Honeywell</Submit>
            </ActionForm>
          )}
        </>
      )}
    </>
  );
}
