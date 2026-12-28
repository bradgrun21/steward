import { automaticVendorSends } from "@/lib/vendor-switch";
import { GroupSummary } from "@/components/nested-list";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { updateCover } from "@/app/actions/home-cover";
import { PhotoInput } from "@/components/photo-input";
import { EXTRAS } from "@/lib/tabs";
import QRCode from "qrcode";
import { invite, revokeInvite } from "@/app/actions/access";
import { addTrade, backupNow, changePassword, removeTrade, saveBrief, saveMyPhone, setMemberActive, updateOrg } from "@/app/actions/settings";
import { ActionForm, Submit } from "@/components/action-form";
import { LevelFields } from "@/components/level-fields";
import Link from "next/link";
import { Card, Field, PageHeader, Tag, inputClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { isRecent, jobStatuses } from "@/lib/jobs";
import { listBackups } from "@/lib/auto-backup";
import { KEEP_DAYS } from "@/lib/backup-keep";
import { formatDate, formatDateTime } from "@/lib/dates";
import { emailConfigured } from "@/lib/notify";
import { BRIEF_HOURS, hourLabel, showPhone } from "@/lib/brief-rules";
import { smsConfigured } from "@/lib/sms";
import { prettyPhone } from "@/lib/inbox";
import { LEGAL } from "@/lib/legal";
import { SmsConsent } from "@/components/sms-consent";
import { TABS } from "@/lib/tabs";
import { ASSET_CATEGORIES } from "@/lib/constants";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { org, user, hidden, siteAdmin } = await requireSession();
  const admin = user.role === "admin";
  const textsOn = smsConfigured();
  const emailOn = emailConfigured();
  const backups = admin ? await listBackups(org.id) : [];
  const jobs = admin ? await jobStatuses() : [];
  const offsite = jobs.find((j) => j.job === "offsite");
  const db = await getDb();
  const team = await db.select().from(schema.users).where(eq(schema.users.orgId, org.id)).orderBy(asc(schema.users.name));
  const pending = admin
    ? await db
        .select()
        .from(schema.invites)
        .where(and(eq(schema.invites.orgId, org.id), isNull(schema.invites.acceptedAt), gt(schema.invites.expiresAt, new Date())))
        .orderBy(asc(schema.invites.email))
    : [];
  const reportUrl = `${await baseUrl()}/report/${org.slug}`;
  const qr = await QRCode.toDataURL(reportUrl, { margin: 1, width: 320 });

  return (
    <>
      <PageHeader title="Settings" action={
          <>
            {!hidden.includes("thermostats") && <Link href="/thermostats" className={secondaryButtonClass}>Thermostats</Link>}
            {!hidden.includes("locations") && <Link href="/locations" className={secondaryButtonClass}>Buildings and rooms</Link>}
          </>
        } />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="font-semibold text-slate-900">Public report link</h2>
          <p className="mt-1 text-sm text-slate-600">
            Anyone with this link or QR code can report a problem without logging in. Post it in the office, the kitchen and volunteer areas.
          </p>
          <div className="mt-4 flex items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr} alt="QR code for the public report form" width={120} height={120} />
            <a href={reportUrl} className="break-all text-sm font-medium text-brand hover:underline">{reportUrl}</a>
          </div>
        </Card>

        {admin && (
          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Organization</h2>
            <Link className="mt-3 block border-b border-slate-100 pb-3 text-sm font-semibold text-brand hover:underline" href="/vendors/hours">
              Office hours and vendor visits
            </Link>
            <details className="mt-3 border-b border-slate-100 pb-3 text-sm">
              <GroupSummary compact icon="camera" title="Workspace photo" />
              <ActionForm action={updateCover} className="mt-3 space-y-3">
                <p className="text-slate-600">This photo appears next to the organization name.</p>
                <PhotoInput name="photo" multiple={false} label="Choose a building photo" />
                <div className="flex flex-wrap gap-2">
                  <Submit>Save photo</Submit>
                  {org.coverPhoto && <Submit variant="secondary" name="cover" value="hide">Hide photo</Submit>}
                </div>
              </ActionForm>
            </details>
            <ActionForm action={updateOrg} className="mt-3 space-y-3">
              <Field label="Name">
                <input name="name" required maxLength={120} defaultValue={org.name} className={inputClass} />
              </Field>
              <Field label="Time zone" hint="Used for due dates, e.g. America/Phoenix.">
                <input name="timezone" required defaultValue={org.timezone} className={inputClass} />
              </Field>
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" name="requireApproval" defaultChecked={org.requireApproval} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                <span>
                  <span className="font-medium">Require approval before work goes to a vendor</span>
                  <span className="block text-xs text-slate-500">
                    An admin approves each new request and sees what similar work cost before. Scheduled maintenance and an
                    admin&apos;s own work orders skip this step.
                  </span>
                </span>
              </label>
              {automaticVendorSends ? (
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input type="checkbox" name="autoDispatch" defaultChecked={org.autoDispatch} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                  <span>
                    <span className="font-medium">Send work orders to vendors automatically</span>
                    <span className="block text-xs text-slate-500">
                      When a new work order has a trade and a vendor covers that trade and site, it goes straight to them.
                    </span>
                  </span>
                </label>
              ) : (
                <div className="text-sm text-slate-700">
                  <input type="hidden" name="autoDispatch" value={org.autoDispatch ? "on" : "off"} />
                  <p className="font-medium">Manual vendor messages</p>
                  <p className="text-xs text-slate-600">
                    Automatic dispatch and visit reminders are paused for everyone. Send jobs and reminders from the work order.
                  </p>
                </div>
              )}
              <fieldset data-extras>
                <legend className="text-sm font-medium text-slate-900">Extra screens</legend>
                <p className="text-xs text-slate-500">Off until you need them. Switching one off hides the screen; nothing is deleted.</p>
                {EXTRAS.map((e) => (
                  <label key={e.key} className="mt-2 flex items-start gap-2 text-sm text-slate-700">
                    <input type="checkbox" name="extra" value={e.key} defaultChecked={(org.extras ?? []).includes(e.key)} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                    <span>
                      <span className="font-medium">{e.label}</span>
                      <span className="block text-xs text-slate-500">{e.hint}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <Field label="Default not-to-exceed ($)" hint="The spending limit placed on each job sent to a vendor.">
                <input name="defaultNte" inputMode="numeric" defaultValue={org.defaultNte ?? ""} className={inputClass} />
              </Field>
              <Submit>Save</Submit>
            </ActionForm>
          </Card>
        )}

        <Card className="p-5">
          <h2 className="font-semibold text-slate-900">Team</h2>
          <ul className="mt-3 divide-y divide-slate-100">
            {team.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2.5">
                <div className="min-w-0">
                  <p className={`truncate text-sm font-medium ${m.active ? "text-slate-900" : "text-slate-400 line-through"}`}>{m.name}</p>
                  <p className="truncate text-xs text-slate-500">{m.email}</p>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  {m.siteAdmin ? (
                    <Tag>Site administrator</Tag>
                  ) : m.role === "admin" ? (
                    <Tag>Admin</Tag>
                  ) : m.role === "client" ? (
                    <Tag>{m.canApprove ? "Client · can approve" : "Client"}</Tag>
                  ) : (
                    <span className="text-xs text-slate-500">
                      Staff {m.canDirect&&"· Director Dashboard "}· {TABS.length - m.hiddenTabs.length} of {TABS.length} screens
                    </span>
                  )}
                  {admin && m.id !== user.id && !m.siteAdmin && (
                    <Link href={`/settings/team/${m.id}`} className="text-sm font-medium text-brand hover:underline">
                      Edit
                    </Link>
                  )}
                  {admin && m.id !== user.id && !m.siteAdmin && (
                    <ActionForm action={setMemberActive.bind(null, m.id, !m.active)}>
                      <Submit variant="link-danger">{m.active ? "Remove access" : "Restore"}</Submit>
                    </ActionForm>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {pending.length > 0 && (
            <div className="mt-4 border-t border-slate-100 pt-4">
              <h3 className="text-sm font-semibold text-slate-900">Invited, not yet joined</h3>
              <ul className="mt-1 divide-y divide-slate-100">
                {pending.map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm text-slate-800">{i.email}</p>
                      <p className="text-xs text-slate-500">{i.role === "admin" ? "Admin" : i.role === "client" ? "Client" : "Staff"}</p>
                    </div>
                    <ActionForm action={revokeInvite.bind(null, i.id)}>
                      <Submit variant="link-danger">Cancel invite</Submit>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {admin && (
            <p className="mt-3 text-sm text-slate-600">
              <Link href="/client" className="font-medium text-brand hover:underline">See what a client sees</Link>
            </p>
          )}
          {admin && (
            <ActionForm action={invite} className="mt-4 space-y-3 border-t border-slate-100 pt-4">
              <h3 className="text-sm font-semibold text-slate-900">Invite someone</h3>
              <p className="text-xs text-slate-500">
                They get a link to choose their own password.{" "}
                {emailConfigured() ? "It is emailed to them, and shown here too." : "Email isn't set up yet, so you send them the link yourself."}
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Name">
                  <input name="name" maxLength={120} className={inputClass} />
                </Field>
                <Field label="Email">
                  <input name="email" type="email" required className={inputClass} />
                </Field>
              </div>
              <LevelFields />
              <Submit variant="secondary">Create invitation</Submit>
            </ActionForm>
          )}
        </Card>

        {admin && (
          <Card className="h-fit p-5">
            <div data-brief>
              <h2 className="font-semibold text-slate-900">Morning brief</h2>
              <p className="mt-1 text-sm text-slate-600">
                One short message each morning: what is on today, what is waiting on you, what has gone quiet and what recurring
                work is due. The text gives the counts and a link; the email lists every item.
              </p>
              <ActionForm action={saveBrief} className="mt-3 space-y-3">
                <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                  <input type="checkbox" name="on" defaultChecked={!!org.brief?.on} className="h-4 w-4 rounded border-slate-300" />
                  Send the morning brief
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Send at">
                    <select name="hour" defaultValue={org.brief?.hour ?? 7} className={inputClass}>
                      {BRIEF_HOURS.map((h) => (
                        <option key={h} value={h}>{hourLabel(h)}</option>
                      ))}
                    </select>
                  </Field>
                  <label className="flex items-center gap-2 self-end pb-2.5 text-sm text-slate-700">
                    <input type="checkbox" name="weekdays" defaultChecked={!!org.brief?.weekdays} className="h-4 w-4 rounded border-slate-300" />
                    Weekdays only
                  </label>
                </div>
                <Field label="Text it to" hint="Mobile numbers, one per line. Only add people who have agreed to get this text.">
                  <textarea name="phones" rows={2} defaultValue={(org.brief?.phones ?? []).map(showPhone).join("\n")} placeholder="(956) 555-0100" className={inputClass} />
                </Field>
                <Field label="Email it to" hint="Email addresses, one per line.">
                  <textarea name="emails" rows={2} defaultValue={(org.brief?.emails ?? []).join("\n")} placeholder="you@example.com" className={inputClass} />
                </Field>
                {!textsOn && <p className="text-xs text-amber-800">Texting isn&apos;t switched on for this site yet, so only the email will go out.</p>}
                {!emailOn && <p className="text-xs text-amber-800">Email isn&apos;t set up for this site yet, so only the text will go out.</p>}
                <div className="flex flex-wrap items-center gap-3">
                  <Submit>Save</Submit>
                  <Submit variant="secondary" name="send" value="1">Save and send one now</Submit>
                  <Link href="/brief" className="text-sm font-semibold text-brand hover:underline">See today&apos;s brief</Link>
                </div>
              </ActionForm>
            </div>
          </Card>
        )}

        {admin && (
          <Card className="h-fit p-5">
            <div data-backups>
              <h2 className="font-semibold text-slate-900">Backup</h2>
              <p className="mt-1 text-sm text-slate-600">
                Every night a copy of all of {org.name}&apos;s records is saved on the server: {KEEP_DAYS} days of daily copies, then one a month for a year.
              </p>
              <p className="mt-2 text-sm font-medium text-slate-900" data-last-backup>
                {backups.length ? `Last copy: ${formatDateTime(backups[0].madeAt, org.timezone)}` : "No automatic copy yet. The first is made within a few minutes of the site starting."}
              </p>
              <ActionForm action={backupNow} className="mt-2">
                <Submit variant="secondary">Back up now</Submit>
              </ActionForm>
              {backups.length > 0 && (
                <details className="mt-3 text-sm">
                  <GroupSummary compact icon="inventory" title="Saved copies" count={backups.length} />
                  <ul className="mt-2 divide-y divide-slate-100 border-y border-slate-100">
                    {backups.map((b) => (
                      <li key={b.date} className="flex items-center justify-between gap-3 py-1.5">
                        <span className="text-slate-700">
                          {formatDate(b.date)} <span className="text-slate-400">· {b.size < 1_000_000 ? `${Math.max(1, Math.round(b.size / 1000))} KB` : `${(b.size / 1_000_000).toFixed(1)} MB`}</span>
                        </span>
                        <a href={`/settings/backup/auto/${b.date}`} className="font-medium text-brand hover:underline">Download</a>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <div className="mt-4 border-t border-slate-100 pt-4">
                <h3 className="text-sm font-semibold text-slate-900">A copy that leaves the server</h3>
                <p className="mt-1 text-sm text-slate-600" data-offsite>
                  {!offsite ? (
                    <>Not set up yet, so everything is on one server. Until it is, download a full copy each month and keep it somewhere else.</>
                  ) : offsite.failingSince ? (
                    <span className="font-medium text-red-700">
                      Not working since {formatDateTime(offsite.failingSince, org.timezone)}.{offsite.lastOkAt ? ` Last good copy: ${formatDateTime(offsite.lastOkAt, org.timezone)}.` : ""}
                    </span>
                  ) : offsite.lastOkAt ? (
                    <>On. Records, photos, invoices and floor plans are copied to separate storage every hour. Last copy: {formatDateTime(offsite.lastOkAt, org.timezone)}.</>
                  ) : (
                    <>Set up. The first copy starts within a few minutes and can take a while.</>
                  )}
                </p>
                <a href="/settings/backup" className={`${secondaryButtonClass} mt-3 inline-flex`}>
                  Download everything
                </a>
              </div>
            </div>
          </Card>
        )}

        {siteAdmin && (
          <Card className="h-fit p-5">
            <div id="jobs" data-jobs>
              <h2 className="font-semibold text-slate-900">Automatic jobs</h2>
              <p className="mt-1 text-sm text-slate-600">
                What Steward does by itself, for every client. {emailOn ? "You get an email when one fails." : "Email isn't set up, so failures only show here and on Today."} Only you see this.
              </p>
              <ul className="mt-3 divide-y divide-slate-100 border-y border-slate-100 text-sm">
                {jobs.map((j) => (
                  <li key={j.job} data-job={j.job} className="py-2.5">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-medium text-slate-900">{j.label}</span>
                      <span className={`shrink-0 text-right ${j.failingSince ? "font-semibold text-red-700" : "text-slate-500"}`}>
                        {j.failingSince ? "Needs a look" : j.lastOkAt ? `Ran ${formatDateTime(j.lastOkAt, org.timezone)}` : "Hasn't run yet"}
                      </span>
                    </div>
                    {j.lastError && j.lastErrorAt && (j.failingSince || isRecent(j.lastErrorAt)) && (
                      <p className="mt-1 whitespace-pre-line text-slate-600">
                        {j.failingSince ? "" : `Last problem, ${formatDateTime(j.lastErrorAt, org.timezone)}: `}
                        {j.lastError}
                      </p>
                    )}
                  </li>
                ))}
                {!offsite && (
                  <li className="flex items-baseline justify-between gap-3 py-2.5">
                    <span className="font-medium text-slate-900">Copy to off-server storage</span>
                    <span className="shrink-0 font-semibold text-amber-800">Not set up</span>
                  </li>
                )}
              </ul>
            </div>
          </Card>
        )}

        {admin && (
          <Card className="h-fit p-5">
            <div data-trades>
            <h2 className="font-semibold text-slate-900">Trades</h2>
            <p className="mt-1 text-sm text-slate-600">
              The list used for vendors, equipment categories and work orders. Add any that are missing, such as Elevators or Pest control.
            </p>
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {ASSET_CATEGORIES.map((t) => (
                <li key={t} className="rounded-full bg-slate-100 px-2.5 py-1 text-sm text-slate-700">{t}</li>
              ))}
              {org.customTrades.map((t) => (
                <li key={t} data-custom-trade={t} className="flex items-center gap-1.5 rounded-full bg-emerald-50 py-1 pl-2.5 pr-1.5 text-sm font-medium text-emerald-900">
                  {t}
                  <ActionForm action={removeTrade.bind(null, t)} className="flex">
                    <button type="submit" aria-label={`Remove ${t}`} className="rounded-full px-1.5 text-emerald-900 hover:bg-emerald-100">×</button>
                  </ActionForm>
                </li>
              ))}
            </ul>
            <ActionForm key={org.customTrades.length} action={addTrade} className="mt-3">
              <div className="flex gap-2">
                <input name="trade" required maxLength={40} placeholder="New trade" aria-label="New trade" className={inputClass} />
                <Submit variant="secondary">Add</Submit>
              </div>
            </ActionForm>
            </div>
          </Card>
        )}

        {admin && (
          <Card className="h-fit p-5">
            <h2 className="font-semibold text-slate-900">Text message wording</h2>
            <p className="mt-1 text-sm text-slate-600">
              Choose the name texts from {org.name} start with, and edit the text templates for vendors and staff.
            </p>
            <Link href="/messages/customize" data-customize className={`${secondaryButtonClass} mt-3 inline-flex`}>
              Customize messages
            </Link>
          </Card>
        )}

        <Card className="h-fit p-5">
          <h2 className="font-semibold text-slate-900">Your text messages</h2>
          <p className="mt-1 text-sm text-slate-600">
            {process.env.TWILIO_PHONE_NUMBER
              ? `Once you agree below, text a problem to ${prettyPhone(process.env.TWILIO_PHONE_NUMBER.replace(/\D/g, ""))} from this number to open a work order. Add photos in the same text or right after.`
              : "Add your mobile number to open work orders by text once texting is switched on."}
          </p>
          <ActionForm action={saveMyPhone} className="mt-3 space-y-3" data-my-phone>
            <Field label="Your mobile number">
              <input name="phone" type="tel" autoComplete="tel" defaultValue={user.phone ?? ""} className={inputClass} />
            </Field>
            <SmsConsent brand={LEGAL.brand} phoneField="phone" defaultChecked={Boolean(user.smsConsentAt)} />
            <Submit variant="secondary">Save</Submit>
          </ActionForm>
        </Card>

        <Card className="h-fit p-5">
          <h2 className="font-semibold text-slate-900">Your password</h2>
          <ActionForm action={changePassword} className="mt-3 space-y-3">
            <Field label="Current password">
              <input name="current" type="password" required autoComplete="current-password" className={inputClass} />
            </Field>
            <Field label="New password">
              <input name="next" type="password" required minLength={10} autoComplete="new-password" className={inputClass} />
            </Field>
            <Submit variant="secondary">Change password</Submit>
          </ActionForm>
        </Card>
      </div>
      <p className="mt-6 text-xs text-slate-500">
        Data is stored in {process.env.DATABASE_URL ? "the hosted database" : "the built-in database on this server"}.
      </p>
    </>
  );
}
