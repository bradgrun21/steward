import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { disconnectHoneywell, removeManualThermostat, saveManualThermostat, syncNow, updateThermostat } from "@/app/actions/thermostats";
import { ActionForm, Submit } from "@/components/action-form";
import { LocationOptions } from "@/components/location-options";
import { PhotoInput } from "@/components/photo-input";
import { Card, Empty, Field, PageHeader, buttonClass, inputClass } from "@/components/ui";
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
import { assetOptions, locationOptions } from "@/lib/queries";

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
  const [integration, every, units, sp, locs] = await Promise.all([
    getIntegration(org.id),
    db.select().from(schema.thermostats).where(eq(schema.thermostats.orgId, org.id)).orderBy(asc(schema.thermostats.siteName), asc(schema.thermostats.name)),
    assetOptions(org.id),
    searchParams,
    locationOptions(org.id),
  ]);
  // ones read from Honeywell, and ones added by hand
  const rows = every.filter((t) => !t.manual);
  const mine = every.filter((t) => t.manual).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const place = new Map(locs.map((l) => [l.id, l.label]));
  const unit = new Map(units.map((a) => [a.id, a.name]));
  // heating and cooling units first, since that's nearly always the answer
  const hvac = units.filter((a) => a.category === "HVAC");
  const rest = units.filter((a) => a.category !== "HVAC");
  const unitOptions = (
    <>
      {hvac.length > 0 && (
        <optgroup label="Heating and cooling">
          {hvac.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </optgroup>
      )}
      {rest.length > 0 && (
        <optgroup label="Other equipment">
          {rest.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </optgroup>
      )}
    </>
  );
  const fields = (t?: (typeof mine)[number]) => (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Label" hint={t ? undefined : "What it's called in the building, or what's written on it."}>
          <input name="name" required maxLength={120} defaultValue={t?.name ?? ""} placeholder="e.g. Sanctuary stage left" className={inputClass} />
        </Field>
        <Field label="Location">
          <select name="locationId" defaultValue={t?.locationId ?? ""} className={inputClass}>
            <option value="">Not set</option>
            <LocationOptions locations={locs} />
          </select>
        </Field>
        <Field label="AC unit it controls">
          <select name="assetId" defaultValue={t?.assetId ?? ""} className={inputClass}>
            <option value="">Not matched yet</option>
            {unitOptions}
          </select>
        </Field>
      </div>
      <Field label="Notes" hint="Make and model, the schedule it should be on, who is allowed to change it. No lock codes.">
        <textarea name="notes" rows={2} maxLength={2000} defaultValue={t?.notes ?? ""} className={inputClass} />
      </Field>
      <PhotoInput name="photo" multiple={false} label={t?.photo ? "Replace the photo" : "Add a photo"} />
    </>
  );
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

      <section className={integration || rows.length ? "mb-6" : "mt-6"} data-my-thermostats>
        <h2 className="mb-2 font-semibold text-slate-900">
          Thermostats you&apos;ve added <span className="font-normal text-slate-500">· {mine.length}</span>
        </h2>
        {mine.length > 0 && (
          <Card className="mb-3 divide-y divide-slate-100">
            {mine.map((t) => (
              <details key={t.id} data-thermostat={t.name} className="px-4 py-3">
                <summary className="flex cursor-pointer items-center gap-3">
                  {t.photo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/files/${t.photo}`} alt="" className="h-11 w-11 shrink-0 rounded-lg border border-slate-200 object-cover" />
                  ) : (
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-slate-100 text-[10px] text-slate-400">No photo</span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-slate-900">{t.name}</span>
                    <span className="block truncate text-sm text-slate-500">{place.get(t.locationId ?? "") ?? "No location set"}</span>
                  </span>
                  {t.assetId && unit.has(t.assetId) ? (
                    <Link href={`/assets/${t.assetId}`} className="shrink-0 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-900 hover:underline">
                      {unit.get(t.assetId)}
                    </Link>
                  ) : (
                    <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">No AC unit matched</span>
                  )}
                </summary>
                <div className="mt-3">
                  {t.notes && <p className="mb-3 whitespace-pre-wrap text-sm text-slate-700">{t.notes}</p>}
                  <ActionForm key={`${t.name}|${t.locationId}|${t.assetId}|${t.notes}|${t.photo}`} action={saveManualThermostat.bind(null, t.id)} className="space-y-3">
                    {fields(t)}
                    <Submit variant="secondary">Save</Submit>
                  </ActionForm>
                  <ActionForm action={removeManualThermostat.bind(null, t.id)} className="mt-2 text-right">
                    <Submit variant="link-danger" confirm={`Remove ${t.name}?`}>Remove</Submit>
                  </ActionForm>
                </div>
              </details>
            ))}
          </Card>
        )}
        <Card className="p-5">
          <details open={mine.length === 0} data-add-thermostat>
            <summary className="cursor-pointer font-medium text-brand">Add a thermostat</summary>
            <p className="mt-2 text-sm text-slate-500">
              For thermostats that aren&apos;t on a connected account: record what it&apos;s called, where it is and which AC unit it runs. These don&apos;t show live temperatures or raise alerts.
            </p>
            <ActionForm key={mine.length} action={saveManualThermostat.bind(null, null)} className="mt-3 space-y-3">
              {fields()}
              <Submit>Add thermostat</Submit>
            </ActionForm>
          </details>
        </Card>
      </section>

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
                  <ActionForm key={`${t.assetId}|${t.monitored}|${t.locationId}`} action={updateThermostat.bind(null, t.id)} className="sm:text-right">
                    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                      <select name="locationId" defaultValue={t.locationId ?? ""} aria-label={`Location of ${t.name}`} className={`${inputClass} sm:w-48`}>
                        <option value="">No location set</option>
                        <LocationOptions locations={locs} />
                      </select>
                      <select name="assetId" defaultValue={t.assetId ?? ""} aria-label={`AC unit for ${t.name}`} className={`${inputClass} sm:w-56`}>
                        <option value="">No AC unit matched</option>
                        {unitOptions}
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
