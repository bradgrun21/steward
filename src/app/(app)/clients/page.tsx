import Link from "next/link";
import { asc, count, desc, eq, inArray } from "drizzle-orm";
import { createClient, openClient } from "@/app/actions/access";
import { ActionForm, Submit } from "@/components/action-form";
import { ApproveCheck } from "@/components/level-fields";
import { TimezoneField } from "@/components/tz-field";
import { Card, Field, PageHeader, Tag, inputClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { ownerScope } from "@/lib/owner-scope";
import { requireSiteAdmin } from "@/lib/auth";
import { ACTIVE_STATUSES } from "@/lib/constants";
import { formatDateTime } from "@/lib/dates";

export const metadata = { title: "Clients" };

const { organizations, users, workOrders, locations, smsSignups } = schema;

// Only the site administrator sees this screen: every organisation on the site.
export default async function ClientsPage() {
  const session = await requireSiteAdmin();
  const { org, home } = session;
  const homeId = home?.id ?? org.id;
  const db = await getDb();
  const orgs = await db.select().from(organizations).orderBy(asc(organizations.name));
  const people = await db.select({ id: users.orgId, n: count() }).from(users).where(eq(users.active, true)).groupBy(users.orgId);
  const open = await db
    .select({ id: workOrders.orgId, n: count() })
    .from(workOrders)
    .where(inArray(workOrders.status, ACTIVE_STATUSES))
    .groupBy(workOrders.orgId);
  const places = await db.select({ id: locations.orgId, n: count() }).from(locations).groupBy(locations.orgId);
  const signups = await db.select().from(smsSignups).where(eq(smsSignups.orgId, homeId)).orderBy(desc(smsSignups.consentAt)).limit(100);
  const num = (rows: { id: string; n: number }[], id: string) => rows.find((r) => r.id === id)?.n ?? 0;

  return (
    <>
      <PageHeader title="Clients" />
      <p className="-mt-3 mb-5 text-sm text-slate-500">
        Every organization on this site. Only you can see this screen. Open a client to work in it as if you were its admin.
      </p>
      {(await ownerScope(session)) && (
        <Link href="/organization?view=clients" className="st-link mb-4 inline-flex">Organization dashboard</Link>
      )}
      <Card className="divide-y divide-slate-100 overflow-hidden">
        {orgs.map((o) => (
          <div key={o.id} data-client={o.name} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
            <div className="min-w-0">
              <p className="flex items-center gap-2 font-semibold text-slate-900">
                <span className="truncate">{o.name}</span>
                {o.id === homeId && <Tag>Yours</Tag>}
                {o.id === org.id && o.id !== homeId && <Tag>Open now</Tag>}
              </p>
              <p className="text-sm text-slate-500">
                {num(people, o.id)} {num(people, o.id) === 1 ? "person" : "people"} · {num(places, o.id)} buildings and rooms ·{" "}
                {num(open, o.id)} open work orders
              </p>
            </div>
            <form action={openClient.bind(null, o.id)}>
              <button className={secondaryButtonClass}>{o.id === homeId ? "Go to yours" : "Open"}</button>
            </form>
          </div>
        ))}
      </Card>

      <Card className="mt-6 max-w-xl p-5">
        <h2 className="font-semibold text-slate-900">Add a client</h2>
        <p className="mt-1 text-sm text-slate-600">
          Creates a separate, empty organization. Nobody in one client can see another client&apos;s data.
        </p>
        <ActionForm action={createClient} className="mt-3 space-y-3">
          <Field label="Client name">
            <input name="orgName" required maxLength={120} placeholder="e.g. Sunrise Bakery" className={inputClass} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Contact's name" hint="Optional.">
              <input name="name" maxLength={120} className={inputClass} />
            </Field>
            <Field label="Contact's email" hint="Leave blank to set it up yourself first.">
              <input name="email" type="email" className={inputClass} />
            </Field>
          </div>
          <Field label="What they can open" hint="Only used if you enter an email. You can change it later in the client's Settings.">
            <select name="role" defaultValue="client" className={inputClass}>
              <option value="client">Client page only: their work, spending and approvals</option>
              <option value="admin">Everything, as the client&apos;s own admin</option>
            </select>
          </Field>
          <ApproveCheck />
          <TimezoneField />
          <Submit>Add client</Submit>
        </ActionForm>
      </Card>

      <Card className="mt-6 max-w-xl p-5">
        <h2 className="font-semibold text-slate-900">Text sign-ups</h2>
        <p className="mt-1 text-sm text-slate-600">
          People who agreed to job texts on the public sign-up page.{" "}
          <Link href="/text" target="_blank" className="font-medium text-brand hover:underline">
            Open the page with the QR code
          </Link>
        </p>
        {signups.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">Nobody has signed up yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 text-sm">
            {signups.map((s) => (
              <li key={s.id} data-signup={s.phone} className="flex flex-wrap justify-between gap-2 py-2">
                <span className="font-medium text-slate-900">
                  {s.name}
                  {s.company ? <span className="font-normal text-slate-500"> · {s.company}</span> : null}
                </span>
                <span className="text-slate-600">
                  +{s.phone} · {formatDateTime(s.consentAt, org.timezone)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
