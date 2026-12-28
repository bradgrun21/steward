import { eventsEnabled } from "@/lib/events-switch";
import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { WorkFilters, WorkHeader, VIEWS } from "@/components/work-views";
import type { WorkView } from "@/lib/work-order-list";
import { addToVisit } from "@/app/actions/focus";
import { ActionForm, Submit } from "@/components/action-form";
import { VisitSelect } from "@/components/visit-card";
import { getDb, schema } from "@/db";
import { Board } from "@/components/board";
import { WorkOrderList } from "@/components/work-order-list";
import { Card, Empty } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { boardData } from "@/lib/board";
import { todayIn } from "@/lib/dates";
import { listWorkOrders } from "@/lib/work-order-list";
import { generateDueMaintenance } from "@/lib/work-orders";

export const metadata = { title: "Work orders" };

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
  const { org, user, home } = await requireTab("work-orders");
  await generateDueMaintenance(org, await baseUrl());
  const sp = await searchParams;
  const view = (Object.keys(VIEWS) as WorkView[]).find((key) => key === sp.view) ?? "active";
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, 100);
  const today = todayIn(org.timezone);
  const board = sp.board === "1";
  const query = new URLSearchParams();
  if (view !== "active") query.set("view", view);
  if (q) query.set("q", q);
  const listUrl = query.size ? `/work-orders?${query}` : "/work-orders";
  const header = <><WorkHeader board={board} listUrl={listUrl} />
    {eventsEnabled && user.role==="admin"&&!home&&<Link className="st-link mb-3 inline-block text-sm" href="/events/asana">Asana inbox ›</Link>}</>;
  if (board) {
    return (
      <div className="st-board">
        {header}
        <Board data={await boardData(org.id)} today={today} admin={user.role === "admin"} />
      </div>
    );
  }
  const rows = await listWorkOrders(org.id, { view, today, userId: user.id, q });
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
          .where(and(eq(schema.pmTasks.orgId, org.id), eq(schema.pmTasks.active, true)))
          .orderBy(asc(schema.pmTasks.title))
      : [];
  // work orders made by a recurring task are the visit itself, so they can't ride on one
  const pickable = rows.filter((r) => !r.wo.pmTaskId);

  return (
    <>
      {header}
      <WorkFilters
        view={view}
        q={q}
        picking={picking}
        bulkUrl={
          view === "active" && tasks.length && pickable.length
            ? picking
              ? listUrl
              : listUrl + (query.size ? "&" : "?") + "pick=1"
            : undefined
        }
      />
      {picking && pickable.length > 0 ? (
        <div data-pick-form>
          <ActionForm action={addToVisit} className="space-y-3">
            <Card className="divide-y divide-slate-100 overflow-hidden">
              {pickable.map(({ wo, location }) => (
                <label key={wo.id} className="flex cursor-pointer items-start gap-3 px-4 py-3 hover:bg-slate-50">
                  <input type="checkbox" name="wo" value={wo.id} className="mt-1 h-5 w-5 rounded border-slate-400" />
                  <span className="min-w-0">
                    <span className="block font-semibold text-slate-900">
                      <span className="mr-2 font-mono text-xs font-normal text-slate-400">#{wo.number}</span>
                      {wo.title}
                    </span>
                    <span className="block truncate text-sm text-slate-500">
                      {[location, wo.reporterName ? `Asked by ${wo.reporterName}` : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </label>
              ))}
            </Card>
            <div className="sticky bottom-20 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-md lg:bottom-4">
              <VisitSelect tasks={tasks} />
              <Submit>Add the ticked ones to this visit</Submit>
            </div>
          </ActionForm>
        </div>
      ) : rows.length ? (
        <WorkOrderList rows={rows} today={today} />
      ) : (
        <Empty title={q ? "No matches" : "Nothing here"}>
          {q ? "Try a different search." : "Work orders in this view will show up here."}
        </Empty>
      )}
    </>
  );
}
