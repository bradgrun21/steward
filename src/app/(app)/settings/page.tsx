import { asc, eq } from "drizzle-orm";
import QRCode from "qrcode";
import { addMember, changePassword, setMemberActive, updateOrg } from "@/app/actions/settings";
import { ActionForm, Submit } from "@/components/action-form";
import Link from "next/link";
import { Card, Field, PageHeader, Tag, inputClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { org, user } = await requireSession();
  const admin = user.role === "admin";
  const db = await getDb();
  const team = await db.select().from(schema.users).where(eq(schema.users.orgId, org.id)).orderBy(asc(schema.users.name));
  const reportUrl = `${await baseUrl()}/report/${org.slug}`;
  const qr = await QRCode.toDataURL(reportUrl, { margin: 1, width: 320 });

  return (
    <>
      <PageHeader title="Settings" action={
          <>
            <Link href="/thermostats" className={secondaryButtonClass}>Thermostats</Link>
            <Link href="/locations" className={secondaryButtonClass}>Buildings and rooms</Link>
          </>
        } />
      <div className="grid gap-6 lg:grid-cols-2">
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
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" name="autoDispatch" defaultChecked={org.autoDispatch} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                <span>
                  <span className="font-medium">Send work orders to vendors automatically</span>
                  <span className="block text-xs text-slate-500">
                    When a new work order has a trade and a vendor covers that trade and site, it goes straight to them.
                  </span>
                </span>
              </label>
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
              <li key={m.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className={`truncate text-sm font-medium ${m.active ? "text-slate-900" : "text-slate-400 line-through"}`}>{m.name}</p>
                  <p className="truncate text-xs text-slate-500">{m.email}</p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  {m.role === "admin" && <Tag>Admin</Tag>}
                  {admin && m.id !== user.id && (
                    <ActionForm action={setMemberActive.bind(null, m.id, !m.active)}>
                      <Submit variant="link-danger">{m.active ? "Remove access" : "Restore"}</Submit>
                    </ActionForm>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {admin && (
            <ActionForm key={team.length} action={addMember} className="mt-4 space-y-3 border-t border-slate-100 pt-4">
              <h3 className="text-sm font-semibold text-slate-900">Add a team member</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Name">
                  <input name="name" required maxLength={120} className={inputClass} />
                </Field>
                <Field label="Email">
                  <input name="email" type="email" required className={inputClass} />
                </Field>
                <Field label="Starting password" hint="At least 10 characters. They can change it.">
                  <input name="password" type="text" required minLength={10} autoComplete="off" className={inputClass} />
                </Field>
                <Field label="Role">
                  <select name="role" defaultValue="staff" className={inputClass}>
                    <option value="staff">Staff</option>
                    <option value="admin">Admin</option>
                  </select>
                </Field>
              </div>
              <Submit variant="secondary">Add team member</Submit>
            </ActionForm>
          )}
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
