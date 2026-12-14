import Link from "next/link";
import { Board } from "@/components/board";
import { WorkOrderList } from "@/components/work-order-list";
import { Empty, PageHeader, buttonClass, inputClass } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { boardData } from "@/lib/board";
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
  searchParams: Promise<{ view?: string; q?: string; board?: string }>;
}) {
  const { org, user } = await requireTab("work-orders");
  await generateDueMaintenance(org, await baseUrl());
  const sp = await searchParams;
  const view = VIEWS.find((v) => v.key === sp.view)?.key ?? "active";
  const q = (sp.q ?? "").trim().slice(0, 100);
  const today = todayIn(org.timezone);
  const board = sp.board === "1";
  const toggle = (
    <div className="inline-flex overflow-hidden rounded-lg border border-slate-300 bg-white text-sm font-semibold" role="group" aria-label="View">
      <Link href="/work-orders" aria-current={board ? undefined : "page"} className={`px-3.5 py-2.5 ${board ? "text-slate-600 hover:bg-slate-50" : "bg-brand text-white"}`}>
        List
      </Link>
      <Link href="/work-orders?board=1" aria-current={board ? "page" : undefined} className={`px-3.5 py-2.5 ${board ? "bg-brand text-white" : "text-slate-600 hover:bg-slate-50"}`}>
        Board
      </Link>
    </div>
  );
  const header = (
    <PageHeader
      title="Work orders"
      action={
        <>
          {toggle}
          <Link href="/work-orders/new" className={buttonClass}>
            New work order
          </Link>
        </>
      }
    />
  );
  if (board) {
    return (
      // the board uses the full width of the screen, not the usual narrow column
      <div className="lg:relative lg:left-1/2 lg:w-[calc(100vw-15rem-5rem)] lg:-translate-x-1/2">
        {header}
        <Board data={await boardData(org.id)} today={today} admin={user.role === "admin"} />
      </div>
    );
  }
  const rows = await listWorkOrders(org.id, { view, userId: user.id, q });

  return (
    <>
      {header}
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
