import { GroupSummary } from "@/components/nested-list";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { addBill, deleteBill, importBills, investigateBill } from "@/app/actions/utilities";
import { ActionForm, Submit } from "@/components/action-form";
import { fileInputClass } from "@/components/documents-card";
import { Card, Empty, Field, PageHeader, inputClass } from "@/components/ui";
import { UsageChart, type ChartBar } from "@/components/usage-chart";
import { AccountForm } from "@/components/utility-forms";
import { getDb, schema } from "@/db";
import { isUuid } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { addDays, formatDate, todayIn } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";
import { UTILITY_LABEL, accountBills, money, wholeMoney } from "@/lib/utilities";

export const metadata = { title: "Utility account" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export default async function UtilityAccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { org } = await requireTab("utilities");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = await getDb();
  const [account] = await db
    .select()
    .from(schema.utilityAccounts)
    .where(and(eq(schema.utilityAccounts.id, id), eq(schema.utilityAccounts.orgId, org.id)));
  if (!account) notFound();
  const [bills, locs] = await Promise.all([accountBills(org.id, account.id), locationOptions(org.id)]);
  const sites = locs.filter((l) => !l.parentId);
  const today = todayIn(org.timezone);

  const sum = (from: string, to: string) => bills.filter((b) => b.periodEnd > from && b.periodEnd <= to).reduce((s, b) => s + b.cost, 0);
  const thisYear = sum(addDays(today, -365), today);
  const priorYear = sum(addDays(today, -730), addDays(today, -365));
  const change = priorYear > 0 && thisYear > 0 ? Math.round((thisYear / priorYear - 1) * 100) : null;

  // chart what we have: usage when bills carry it, otherwise cost
  const byUsage = bills.some((b) => b.usage);
  const unit = account.unit;
  const bars: ChartBar[] = bills.slice(-24).map((b) => {
    const [y, m] = b.periodEnd.split("-");
    return {
      key: b.id,
      month: MONTHS[+m - 1],
      year: y,
      value: byUsage ? (b.usage ?? 0) : b.cost / 100,
      valueLabel: byUsage ? `${(b.usage ?? 0).toLocaleString("en-US")} ${unit}` : money(b.cost),
      detail: `Bill ending ${formatDate(b.periodEnd)}${byUsage ? ` · ${money(b.cost)}` : ""}`,
      flag: b.flagReason,
    };
  });
  const latest = bills[bills.length - 1];
  const template = toCsv([
    ["Period end", "Days", "Usage", "Cost"],
    ["2026-01-14", 30, 11800, "1420.55"],
    ["2026-02-13", 30, 10950, "1318.02"],
  ]);

  return (
    <>
      <PageHeader
        title={account.name}
        subtitle={[UTILITY_LABEL[account.type], account.provider, account.accountNumber && `Acct ${account.accountNumber}`]
          .filter(Boolean)
          .join(" · ")}
        back={{ href: "/utilities", label: "Utilities" }}
      />

      {latest?.flagReason && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
          <p className="text-sm font-semibold text-amber-900">
            ! {latest.flagReason} <span className="font-normal">(bill ending {formatDate(latest.periodEnd)})</span>
          </p>
          {latest.workOrderId ? (
            <Link href={`/work-orders/${latest.workOrderId}`} className="text-sm font-semibold text-brand hover:underline">
              View the work order
            </Link>
          ) : (
            <ActionForm action={investigateBill.bind(null, latest.id)}>
              <Submit>Open a work order</Submit>
            </ActionForm>
          )}
        </div>
      )}

      {bills.length === 0 ? (
        <Empty title="No bills yet">Enter the latest bill below, or import past bills from a spreadsheet.</Empty>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Card className="p-4">
              <p className="text-2xl font-bold text-slate-900">{wholeMoney(thisYear)}</p>
              <p className="text-sm text-slate-600">Last 12 months</p>
            </Card>
            <Card className="p-4">
              <p className="text-2xl font-bold text-slate-900">{change === null ? "—" : `${change > 0 ? "+" : ""}${change}%`}</p>
              <p className="text-sm text-slate-600">Compared with the 12 months before</p>
            </Card>
            <Card className="col-span-2 p-4 sm:col-span-1">
              <p className="text-2xl font-bold text-slate-900">{money(latest.cost)}</p>
              <p className="text-sm text-slate-600">Latest bill, {formatDate(latest.periodEnd)}</p>
            </Card>
          </div>
          <Card className="mb-4 p-4">
            <h2 className="mb-2 text-sm font-semibold text-slate-900">
              {byUsage ? `Use per bill${unit ? ` (${unit})` : ""}` : "Cost per bill"}
              {bills.length > 24 && <span className="font-normal text-slate-500"> · last 24 bills</span>}
            </h2>
            <UsageChart bars={bars} label={byUsage ? `${UTILITY_LABEL[account.type]} use` : "Cost"} prefix={byUsage ? "" : "$"} />
            {bars.some((b) => b.flag) && (
              <p className="mt-1 text-xs text-slate-500">
                <span className="font-bold text-amber-800">!</span> marks bills with unusually high use.
              </p>
            )}
          </Card>
          <Card className="mb-6 overflow-x-auto">
            <table className="w-full min-w-[30rem] text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2 font-medium">Period ending</th>
                  <th className="px-4 py-2 text-right font-medium">Days</th>
                  <th className="px-4 py-2 text-right font-medium">Use{unit ? ` (${unit})` : ""}</th>
                  <th className="px-4 py-2 text-right font-medium">Cost</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[...bills].reverse().map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-2 text-slate-900">
                      {formatDate(b.periodEnd)}
                      {b.flagReason && <span className="block text-xs font-semibold text-amber-800">! {b.flagReason}</span>}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-slate-600">{b.days ?? "—"}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-slate-900">{b.usage?.toLocaleString("en-US") ?? "—"}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-slate-900">{money(b.cost)}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">
                      {b.storedName && (
                        <a href={`/docs/bill/${b.id}`} target="_blank" rel="noreferrer" className="mr-3 text-sm font-medium text-brand hover:underline">
                          View
                        </a>
                      )}
                      <ActionForm action={deleteBill.bind(null, b.id)} className="inline">
                        <Submit variant="link-danger" confirm={`Remove the bill ending ${formatDate(b.periodEnd)}?`}>Remove</Submit>
                      </ActionForm>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-3 font-semibold text-slate-900">Enter a bill</h2>
          <ActionForm key={bills.length} action={addBill.bind(null, account.id)} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Period ended">
                <input name="periodEnd" type="date" required max={today} className={inputClass} />
              </Field>
              <Field label="Days in period">
                <input name="days" type="number" min={1} max={120} placeholder="30" className={inputClass} />
              </Field>
              <Field label={`Use${unit ? ` (${unit})` : ""}`}>
                <input name="usage" inputMode="decimal" className={inputClass} />
              </Field>
              <Field label="Total ($)">
                <input name="cost" inputMode="decimal" required className={inputClass} />
              </Field>
            </div>
            <Field label="Copy of the bill (optional)" hint="PDF or a photo.">
              <input name="file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className={fileInputClass} />
            </Field>
            <Submit>Save bill</Submit>
          </ActionForm>
        </Card>
        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Import past bills</h2>
            <p className="mb-3 mt-1 text-sm text-slate-500">
              Most providers let you download a year or two of history. Use columns Period end, Days, Usage and Cost (
              <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(template)}`} download="utility-bills-template.csv" className="font-medium text-brand hover:underline">
                template
              </a>
              ).
            </p>
            <ActionForm action={importBills.bind(null, account.id)} className="space-y-3">
              <input name="file" type="file" accept=".csv,text/csv" required aria-label="Spreadsheet (CSV)" className={fileInputClass} />
              <Submit variant="secondary">Import</Submit>
            </ActionForm>
          </Card>
          <Card className="p-5">
            <details>
              <GroupSummary compact icon="expenses" title="Account details" />
              <div className="mt-4">
                <AccountForm account={account} sites={sites} />
              </div>
            </details>
          </Card>
        </div>
      </div>
    </>
  );
}
