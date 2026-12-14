import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { Card, Empty, PageHeader, Tag } from "@/components/ui";
import { AccountForm } from "@/components/utility-forms";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { addDays, formatDate, todayIn } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";
import { UTILITY_LABEL, wholeMoney } from "@/lib/utilities";

export const metadata = { title: "Utilities" };

const { utilityAccounts, utilityBills } = schema;

export default async function UtilitiesPage() {
  const { org } = await requireTab("utilities");
  const db = await getDb();
  const [accounts, bills, locs] = await Promise.all([
    db.select().from(utilityAccounts).where(eq(utilityAccounts.orgId, org.id)).orderBy(asc(utilityAccounts.name)),
    db.select().from(utilityBills).where(eq(utilityBills.orgId, org.id)).orderBy(asc(utilityBills.periodEnd)),
    locationOptions(org.id),
  ]);
  const sites = locs.filter((l) => !l.parentId);
  const yearAgo = addDays(todayIn(org.timezone), -365);
  const rows = accounts.map((a) => {
    const mine = bills.filter((b) => b.accountId === a.id);
    const last = mine[mine.length - 1];
    return {
      a,
      last,
      count: mine.length,
      year: mine.filter((b) => b.periodEnd > yearAgo).reduce((s, b) => s + b.cost, 0),
      site: sites.find((s) => s.id === a.siteId)?.name,
    };
  });
  const total = rows.reduce((s, r) => s + r.year, 0);
  const flagged = rows.filter((r) => r.last?.flagReason && !r.last.workOrderId).length;

  return (
    <>
      <PageHeader title="Utilities" subtitle="Track every bill, see the trend, and catch leaks and waste early." />
      {rows.length === 0 ? (
        <Empty title="No utility accounts yet">Add one account per meter below, then enter or import its bills.</Empty>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3">
            <Card className="p-4">
              <p className="text-2xl font-bold text-slate-900">{wholeMoney(total)}</p>
              <p className="text-sm text-slate-600">Spent in the last 12 months</p>
            </Card>
            <Card className="p-4">
              <p className="text-2xl font-bold text-slate-900">{flagged}</p>
              <p className="text-sm text-slate-600">Latest bills with unusually high use</p>
            </Card>
          </div>
          <Card className="divide-y divide-slate-100 overflow-hidden">
            {rows.map(({ a, last, year, site, count }) => (
              <Link key={a.id} href={`/utilities/${a.id}`} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-slate-50">
                <div className="min-w-0">
                  <p className={`truncate font-semibold ${a.active ? "text-slate-900" : "text-slate-400"}`}>{a.name}</p>
                  <p className="truncate text-sm text-slate-500">
                    {[UTILITY_LABEL[a.type], a.provider, site].filter(Boolean).join(" · ")}
                  </p>
                  {last?.flagReason && <p className="mt-0.5 text-sm font-semibold text-amber-800">! {last.flagReason}</p>}
                </div>
                <div className="shrink-0 text-right">
                  {count === 0 ? (
                    <Tag>No bills yet</Tag>
                  ) : (
                    <>
                      <p className="font-semibold text-slate-900">{wholeMoney(year)}</p>
                      <p className="text-xs text-slate-500">last 12 months</p>
                      <p className="text-xs text-slate-500">Latest {formatDate(last.periodEnd)}</p>
                    </>
                  )}
                </div>
              </Link>
            ))}
          </Card>
        </>
      )}
      <section className="mt-8">
        <h2 className="mb-2 font-semibold text-slate-900">Add an account</h2>
        <Card className="p-5">
          <AccountForm sites={sites} />
        </Card>
      </section>
    </>
  );
}
