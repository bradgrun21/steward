import Link from "next/link";
import { Decide, JobRows, money } from "@/components/client-parts";
import { Icon } from "@/components/icon";
import { Card, buttonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireClient } from "@/lib/auth";
import { INSPECTION_DAYS, clientHome } from "@/lib/client-view";
import { formatDate } from "@/lib/dates";
import { priceHistory } from "@/lib/pricing";
import { monthName } from "@/lib/report-math";
import { and, eq, inArray } from "drizzle-orm";

const SHOW = 6;

function Head({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-slate-100 px-5 py-4">
      <h2 className="font-semibold text-slate-900">{title}</h2>
      {children}
    </div>
  );
}
const Nothing = ({ children }: { children: React.ReactNode }) => <p className="px-5 py-5 text-sm text-slate-500">{children}</p>;

export default async function ClientHome() {
  const { user, org, preview } = await requireClient();
  const { today, waiting, open, finished, upcoming, spending } = await clientHome(org);
  const decides = preview || user.canApprove;
  const day = (d: Date) => d.toLocaleDateString("en-US", { timeZone: org.timezone, month: "short", day: "numeric" });
  // price history reads the whole job; the page only ever gets the range
  const similar = new Map<string, { low: number; high: number }>();
  if (decides && waiting.length) {
    const db = await getDb();
    const rows = await db.select().from(schema.workOrders).where(and(eq(schema.workOrders.orgId, org.id), inArray(schema.workOrders.id, waiting.slice(0, 10).map((w) => w.id))));
    for (const wo of rows) {
      const past = await priceHistory(wo);
      if (past) similar.set(wo.id, { low: past.low, high: past.high });
    }
  }
  const most = Math.max(...spending.months.map((m) => m.amount), 1);
  const late = upcoming.filter((u) => u.late).length;

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Hello, {user.name.split(" ")[0]}</h1>
          <p className="mt-1 text-slate-600" data-summary>
            {open.length === 0 ? "No open work" : `${open.length} open ${open.length === 1 ? "job" : "jobs"}`}
            {waiting.length > 0 && `, ${waiting.length} waiting for approval`}
            {late > 0 && `, ${late} ${late === 1 ? "inspection" : "inspections"} past due`}.
          </p>
        </div>
        <Link href="/client/report" className={buttonClass}>
          <Icon name="plus" className="size-4" /> Report a problem
        </Link>
      </div>

      {waiting.length > 0 && (
        <section className="mb-6" data-section="approvals">
          <h2 className="mb-3 font-semibold text-slate-900">{decides ? "Waiting for your approval" : "Waiting for approval"}</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {waiting.map((j) => (
              <Card key={j.id} className="border-l-4 border-l-amber-400 p-5">
                <Link href={`/client/job/${j.id}`} className="font-semibold text-slate-900 hover:underline">
                  {j.title}
                </Link>
                <p className="mt-0.5 text-sm text-slate-500">{[j.where, `Reported ${day(j.createdAt)}`].filter(Boolean).join(" · ")}</p>
                {j.description && <p className="mt-2 line-clamp-3 whitespace-pre-line text-sm text-slate-700">{j.description}</p>}
                {decides && <Decide job={j} limit={org.defaultNte} similar={similar.get(j.id) ?? null} />}
              </Card>
            ))}
          </div>
        </section>
      )}

      {/* one list on a phone, two columns that fill evenly on a wider screen */}
      <div className="grid items-start gap-6 md:grid-cols-2">
        <div className="contents md:grid md:gap-6">
        <section data-section="open" className="order-1 md:order-none"><Card className="overflow-hidden">
          <Head title="Open work">
            {open.length > SHOW && (
              <Link href="/client/work" className="st-link">
                See all {open.length}
              </Link>
            )}
          </Head>
          {open.length ? <JobRows jobs={open.slice(0, SHOW)} day={day} /> : <Nothing>Nothing open right now.</Nothing>}
        </Card></section>
        <section data-section="finished" className="order-4 md:order-none"><Card className="overflow-hidden">
          <Head title="Recently finished">
            {finished.length > 0 && (
              <Link href="/client/work?show=finished" className="st-link">
                See all
              </Link>
            )}
          </Head>
          {finished.length ? <JobRows jobs={finished} day={day} /> : <Nothing>Finished work will show here.</Nothing>}
        </Card></section>
        </div>
        <div className="contents md:grid md:gap-6">
        <section data-section="upcoming" className="order-2 md:order-none"><Card className="overflow-hidden">
          <Head title="Coming up" />
          {upcoming.length ? (
            <ul className="divide-y divide-slate-100">
              {upcoming.slice(0, 10).map((u) => {
                const body = (
                  <>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-slate-900">{u.title}</p>
                      <p className="mt-0.5 text-sm text-slate-500">{[u.kind, u.detail].filter(Boolean).join(" · ")}</p>
                    </div>
                    <p className={`shrink-0 text-right text-sm ${u.late ? "font-semibold text-red-700" : "text-slate-700"}`}>
                      {u.late ? "Was due " : ""}
                      {formatDate(u.day)}
                    </p>
                  </>
                );
                const row = "flex items-start gap-3 px-5 py-3.5";
                return (
                  <li key={u.kind + u.id} data-upcoming={u.kind}>
                    {u.jobId ? (
                      <Link href={`/client/job/${u.jobId}`} className={`${row} hover:bg-slate-50`}>
                        {body}
                      </Link>
                    ) : (
                      <div className={row}>{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <Nothing>No inspections due in the next {INSPECTION_DAYS} days, and no visits booked.</Nothing>
          )}
        </Card></section>
        <section data-section="spending" className="order-3 md:order-none"><Card className="overflow-hidden">
          <Head title="Spending" />
          <div className="p-5">
            <dl className="grid grid-cols-3 gap-3">
              {[
                ["This month", spending.month],
                ["Last month", spending.lastMonth],
                [`${today.slice(0, 4)} so far`, spending.year],
              ].map(([label, n]) => (
                <div key={label}>
                  <dt className="text-sm text-slate-500">{label}</dt>
                  <dd className="text-xl font-bold tabular-nums text-slate-900">{money(Math.round(Number(n)))}</dd>
                </div>
              ))}
            </dl>
            <ul className="mt-5 space-y-2" aria-label="Spending in each of the last six months">
              {spending.months.map((m) => (
                <li key={m.month} className="grid grid-cols-[2.5rem_1fr_4.5rem] items-center gap-3 text-sm">
                  <span className="text-slate-600">{monthName(m.month).slice(0, 3)}</span>
                  <span className="h-3 rounded-r bg-slate-100">
                    <span className="block h-3 rounded-r bg-brand" style={{ width: `${(m.amount / most) * 100}%` }} />
                  </span>
                  <span className="text-right tabular-nums text-slate-900">{money(Math.round(m.amount))}</span>
                </li>
              ))}
            </ul>
            {spending.places.length > 1 && (
              <div className="mt-5 border-t border-slate-100 pt-4">
                <h3 className="text-sm font-semibold text-slate-900">By building, {today.slice(0, 4)} so far</h3>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {spending.places.map((p) => (
                    <li key={p.name} className="flex justify-between gap-3">
                      <span className="min-w-0 truncate text-slate-700">{p.name}</span>
                      <span className="tabular-nums text-slate-900">{money(Math.round(p.amount))}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="mt-4 text-xs text-slate-500">Bills recorded on finished and open work. Utility bills aren&apos;t included.</p>
          </div>
        </Card></section>
        </div>
      </div>
    </>
  );
}
