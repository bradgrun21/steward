import { notFound } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { deleteTask } from "@/app/actions/maintenance";
import { Submit } from "@/components/action-form";
import { FocusCard } from "@/components/focus-card";
import { TaskForm } from "@/components/task-form";
import { WorkOrderList } from "@/components/work-order-list";
import { Card, PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { isUuid } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { ACTIVE_STATUSES } from "@/lib/constants";
import { todayIn } from "@/lib/dates";
import { listMaps } from "@/lib/maps";
import { assetOptions, locationOptions, teamOptions, vendorOptions } from "@/lib/queries";
import { listWorkOrders } from "@/lib/work-order-list";
import { tradesFor } from "@/lib/constants";

export const metadata = { title: "Recurring task" };

const { pmTasks, workOrders, focusItems } = schema;

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { org } = await requireTab("maintenance");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = await getDb();
  const [task] = await db
    .select()
    .from(pmTasks)
    .where(and(eq(pmTasks.id, id), eq(pmTasks.orgId, org.id)));
  if (!task) notFound();
  const today = todayIn(org.timezone);
  const [locations, assets, team, vendors, history, focus, open, maps] = await Promise.all([
    locationOptions(org.id),
    assetOptions(org.id),
    teamOptions(org.id),
    vendorOptions(org.id),
    listWorkOrders(org.id, { where: eq(workOrders.pmTaskId, task.id), limit: 20 }),
    db.select().from(focusItems).where(eq(focusItems.pmTaskId, task.id)).orderBy(asc(focusItems.createdAt)),
    db
      .select({ id: workOrders.id, number: workOrders.number })
      .from(workOrders)
      .where(and(eq(workOrders.pmTaskId, task.id), inArray(workOrders.status, ACTIVE_STATUSES)))
      .limit(1)
      .then((r) => r[0] ?? null),
    listMaps(org.id),
  ]);
  // what's waiting for the next visit, plus anything on the visit that's open now
  const current = focus.filter((f) => !f.workOrderId || f.workOrderId === open?.id);
  const fromIds = current.map((f) => f.sourceWorkOrderId).filter((v): v is string => !!v);
  const fromRows = fromIds.length
    ? await db.select({ id: workOrders.id, number: workOrders.number, reporterName: workOrders.reporterName }).from(workOrders).where(inArray(workOrders.id, fromIds))
    : [];
  const sources = Object.fromEntries(current.flatMap((f) => {
    const w = fromRows.find((r) => r.id === f.sourceWorkOrderId);
    return w ? [[f.id, w]] : [];
  }));
  const requests = current.filter((f) => sources[f.id] && !f.done).length;
  return (
    <>
      <PageHeader title={task.title} back={{ href: "/upkeep", label: "Upkeep" }} />
      <Card className="p-5">
        {task.photo && (
          <a href={`/files/${task.photo}`} target="_blank" rel="noreferrer" data-task-sticker className="mb-4 flex items-center gap-3 text-sm font-medium text-brand hover:underline">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/files/${task.photo}`} alt="" className="h-16 w-16 rounded-lg border border-slate-200 object-cover" />
            The sticker or certificate this was set up from
          </a>
        )}
        <TaskForm trades={tradesFor(org)} vendors={vendors} task={task} locations={locations} assets={assets} team={team} today={today} />
      </Card>
      <div className="mt-6">
        <FocusCard
          target="task"
          id={task.id}
          items={current}
          timezone={org.timezone}
          maps={maps}
          sources={sources}
          hint={
            requests
              ? `${requests} ${requests === 1 ? "request is" : "requests are"} waiting for this visit. Check each off once it's done and its work order closes.`
              : open
              ? `Work order #${open.number} is open for this round, so anything you add goes on it and the vendor sees it right away.`
              : "Add things to pay attention to as you notice them. They go on the next work order and to the vendor with the reminder."
          }
        />
      </div>
      {history.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 font-semibold text-slate-900">Work orders from this task</h2>
          <WorkOrderList rows={history} today={today} />
        </section>
      )}
      <form action={deleteTask.bind(null, task.id)} className="mt-6">
        <Submit variant="link-danger" confirm="Delete this recurring task? Past work orders are kept.">
          Delete this task
        </Submit>
      </form>
    </>
  );
}
