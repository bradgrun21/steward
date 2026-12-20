import { and, desc, eq, gte, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSiteAdmin } from "@/lib/auth";
import { getDb, schema } from "@/db";

const { websiteLeads: leads, websiteStats: stats } = schema;

async function operator() {
  const { org, home } = await requireSiteAdmin();
  const id = home?.id ?? org.id;
  return process.env.GRUN_INTAKE_ORG === id && org.id === id ? id : null;
}

async function classify(form: FormData) {
  "use server";
  const orgId = await operator();
  const id = z.uuid().parse(form.get("id"));
  const status = z.enum(["new", "reviewed", "archived"]).parse(form.get("status"));
  if (!orgId) throw new Error("Open your own organization first.");
  const db = await getDb();
  await db.update(leads).set({ status }).where(and(eq(leads.orgId, orgId), eq(leads.id, id)));
  revalidatePath("/clients");
}

const names: Record<string,string> = {
  visit: "Homepage views", main: "Commercial selected", founder: "Story selected",
  film_complete: "Videos completed", report: "Reports viewed", compare: "Cost estimates used",
  assessment: "Plans created", review: "Requests reviewed", email_open: "Email links tapped",
  food: "Food and retail referrals", campus: "Campus referrals", commercial: "Office referrals",
  scenario: "Examples explored",
};

export async function WebsiteLeads() {
  const orgId = await operator();
  if (!orgId) return null;
  const db = await getDb();
  const rows = await db.select().from(leads).where(eq(leads.orgId, orgId))
    .orderBy(sql`case when ${leads.status}='new' then 0 when ${leads.status}='reviewed' then 1 else 2 end`, desc(leads.createdAt)).limit(100);
  const totals = await db.select({ event: stats.event, total: sql<number>`sum(${stats.count})`.mapWith(Number) })
    .from(stats).where(and(eq(stats.orgId, orgId), gte(stats.day, sql`(now() AT TIME ZONE 'America/Chicago')::date - 29`)))
    .groupBy(stats.event);
  return (
    <section className="mb-5 rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold">Website inquiries</h2>
      <p className="text-sm text-slate-600">New requests first, up to 100. Confirm times personally. Changing status sends nothing.</p>
      {rows.length === 0 && <p className="mt-3 text-sm">No requests yet.</p>}
      {rows.map(r => (
        <details key={r.id} className="mt-3 border-t border-slate-100 pt-3 text-sm break-words">
          <summary className="cursor-pointer font-semibold">{r.company} · {r.name} · {r.status} · {r.createdAt.toLocaleDateString("en-US",{ timeZone: "America/Chicago" })}</summary>
          <p className="my-2">{r.email} · Requested time — {r.preferred}</p>
          <p className="whitespace-pre-wrap">{r.brief}</p>
          <form action={classify} className="mt-2 flex flex-wrap gap-3">
            <input type="hidden" name="id" value={r.id} />
            {(["new","reviewed","archived"] as const).filter(s => s !== r.status).map(s =>
              <button key={s} className="rounded-lg border border-slate-300 px-3 py-2" name="status" value={s}>Mark {s}</button>
            )}
          </form>
        </details>
      ))}
      <details className="mt-5 text-sm">
        <summary className="cursor-pointer font-medium">Website activity over 30 days</summary>
        <p className="my-2 text-slate-500">These counts include repeat visits. Opening an email draft does not confirm delivery.</p>
        {Object.entries(names).map(([key, label]) => <p key={key}>{label} · {totals.find(t => t.event === key)?.total ?? 0}</p>)}
      </details>
    </section>
  );
}
