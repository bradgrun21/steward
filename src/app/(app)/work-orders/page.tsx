import { and, asc, eq } from "drizzle-orm";
import Link from "next/link";
import { addToVisit } from "@/app/actions/focus";
import { ActionForm, Submit } from "@/components/action-form";
import { VisitSelect } from "@/components/visit-card";
import { getDb, schema } from "@/db";
import { Board } from "@/components/board";
import { WorkOrderList } from "@/components/work-order-list";
import {
  Card,
  Empty,
  PageHeader,
  buttonClass,
  inputClass,
} from "@/components/ui";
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
  { key: "visit", label: "Waiting on a visit" },
  { key: "done", label: "Closed" },
  { key: "all", label: "All" },
] as const;

export default async function WorkOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string;
    q?: string;
    board?: string;
    pick?: string;
  }>;
}) {
  const { org, user } = await requireTab("work-orders");
  await generateDueMaintenance(org, await baseUrl());
  const sp = await searchParams;
  const view = VIEWS.find((v) => v.key === sp.view)?.key ?? "active";
  const q = (sp.q ?? "").trim().slice(0, 100);
  const today = todayIn(org.timezone);
  const board = sp.board === "1";
  const toggle = (
    <div
      className="inline-flex overflow-hidden rounded-lg border border-slate-300 bg-white text-sm font-semibold"
      role="group"
      aria-label="View"
    >
      <Link
        href="/work-orders"
        aria-current={board ? undefined : "page"}
        className={`px-3.5 py-2.5 ${board ? "text-slate-600 hover:bg-slate-50" : "bg-brand text-white"}`}
      >
        List
      </Link>
      <Link
        href="/work-orders?board=1"
        aria-current={board ? "page" : undefined}
        className={`px-3.5 py-2.5 ${board ? "bg-brand text-white" : "text-slate-600 hover:bg-slate-50"}`}
      >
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
      <div className="lg:relative lg:left-1/2 lg:w-[calc(100vw-4rem)] lg:-translate-x-1/2">
        {header}
        <Board
          data={await boardData(org.id)}
          today={today}
          admin={user.role === "admin"}
        />
      </div>
    );
  }
  const rows = await listWorkOrders(org.id, { view, userId: user.id, q });
  const picking = sp.pick === "1" && view === "active";
  const db = await getDb();
  const tasks =
    view === "active"
      ? await db
          .select({
            id: schema.pmTasks.id,
            title: schema.pmTasks.title,
            nextDueDate: schema.pmTasks.nextDueDate,
          })
          .from(schema.pmTasks)
          .where(
            and(
              eq(schema.pmTasks.orgId, org.id),
              eq(schema.pmTasks.active, true),
            ),
          )
          .orderBy(asc(schema.pmTasks.title))
      : [];
  // work orders made by a recurring task are the visit itself, so they can't ride on one
  const pickable = rows.filter((r) => !r.wo.pmTaskId);

  return (
    <>
      {header}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex gap-1 overflow-x-auto rounded-lg bg-slate-200/70 p-1">
          {VIEWS.map((v) => (
            <Link
              key={v.key}
              href={{
                pathname: "/work-orders",
                query: { view: v.key, ...(q ? { q } : {}) },
              }}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium ${
                view === v.key
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {v.label}
            </Link>
          ))}
        </div>
        <form className="min-w-40 flex-1" role="search">
          <input type="hidden" name="view" value={view} />
          <input
            name="q"
            defaultValue={q}
            placeholder="Search title or #number"
            aria-label="Search work orders"
            className={inputClass}
          />
        </form>
      </div>
      {view === "active" && tasks.length > 0 && pickable.length > 0 && (
        <p className="mb-3 text-sm">
          <Link
            href={{
              pathname: "/work-orders",
              query: picking
                ? q
                  ? { q }
                  : {}
                : { pick: "1", ...(q ? { q } : {}) },
            }}
            data-pick-toggle
            className="font-medium text-brand hover:underline"
          >
            {picking ? "Back to the list" : "Add several to a recurring visit"}
          </Link>
        </p>
      )}
      {picking && pickable.length > 0 ? (
        <div data-pick-form>
          <ActionForm action={addToVisit} className="space-y-3">
            <Card className="divide-y divide-slate-100 overflow-hidden">
              {pickable.map(({ wo, location }) => (
                <label
                  key={wo.id}
                  className="flex cursor-pointer items-start gap-3 px-4 py-3 hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    name="wo"
                    value={wo.id}
                    className="mt-1 h-5 w-5 rounded border-slate-400"
                  />
                  <span className="min-w-0">
                    <span className="block font-semibold text-slate-900">
                      <span className="mr-2 font-mono text-xs font-normal text-slate-400">
                        #{wo.number}
                      </span>
                      {wo.title}
                    </span>
                    <span className="block truncate text-sm text-slate-500">
                      {[
                        location,
                        wo.reporterName ? `Asked by ${wo.reporterName}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </label>
              ))}
            </Card>
            <div className="sticky bottom-20 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-md sm:bottom-4">
              <VisitSelect tasks={tasks} />
              <Submit>Add the ticked ones to this visit</Submit>
            </div>
          </ActionForm>
        </div>
      ) : rows.length ? (
        <WorkOrderList rows={rows} today={today} />
      ) : (
        <Empty title={q ? "No matches" : "Nothing here"}>
          {q
            ? "Try a different search."
            : "Work orders in this view will show up here."}
        </Empty>
      )}
    </>
  );
}
