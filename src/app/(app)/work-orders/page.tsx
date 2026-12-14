import Link from "next/link";
import { WorkOrderList } from "@/components/work-order-list";
import { Empty, PageHeader, buttonClass, inputClass } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { todayIn } from "@/lib/dates";
import { listWorkOrders } from "@/lib/work-order-list";
import { generateDueMaintenance } from "@/lib/work-orders";

export const metadata = { title: "Work orders" };

const VIEWS = [
  { key: "active", label: "Active" },
  { key: "approval", label: "Needs approval" },
  { key: "mine", label: "Assigned to me" },
  { key: "done", label: "Closed" },
  { key: "all", label: "All" },
] as const;

export default async function WorkOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; q?: string }>;
}) {
  const { org, user } = await requireTab("work-orders");
  await generateDueMaintenance(org, await baseUrl());
  const sp = await searchParams;
  const view = VIEWS.find((v) => v.key === sp.view)?.key ?? "active";
  const q = (sp.q ?? "").trim().slice(0, 100);
  const rows = await listWorkOrders(org.id, { view, userId: user.id, q });
  const today = todayIn(org.timezone);

  return (
    <>
      <PageHeader
        title="Work orders"
        action={
          <Link href="/work-orders/new" className={buttonClass}>
            New work order
          </Link>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex gap-1 overflow-x-auto rounded-lg bg-slate-200/70 p-1">
          {VIEWS.map((v) => (
            <Link
              key={v.key}
              href={{ pathname: "/work-orders", query: { view: v.key, ...(q ? { q } : {}) } }}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium ${
                view === v.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {v.label}
            </Link>
          ))}
        </div>
        <form className="min-w-40 flex-1" role="search">
          <input type="hidden" name="view" value={view} />
          <input name="q" defaultValue={q} placeholder="Search title or #number" aria-label="Search work orders" className={inputClass} />
        </form>
      </div>
      {rows.length ? (
        <WorkOrderList rows={rows} today={today} />
      ) : (
        <Empty title={q ? "No matches" : "Nothing here"}>
          {q ? "Try a different search." : "Work orders in this view will show up here."}
        </Empty>
      )}
    </>
  );
}
