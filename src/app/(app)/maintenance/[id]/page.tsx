import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { deleteTask } from "@/app/actions/maintenance";
import { Submit } from "@/components/action-form";
import { TaskForm } from "@/components/task-form";
import { WorkOrderList } from "@/components/work-order-list";
import { Card, PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { isUuid } from "@/lib/asset-lookup";
import { requireSession } from "@/lib/auth";
import { todayIn } from "@/lib/dates";
import { assetOptions, locationOptions, teamOptions } from "@/lib/queries";
import { listWorkOrders } from "@/lib/work-order-list";

export const metadata = { title: "Recurring task" };

const { pmTasks, workOrders } = schema;

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { org } = await requireSession();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = await getDb();
  const [task] = await db
    .select()
    .from(pmTasks)
    .where(and(eq(pmTasks.id, id), eq(pmTasks.orgId, org.id)));
  if (!task) notFound();
  const today = todayIn(org.timezone);
  const [locations, assets, team, history] = await Promise.all([
    locationOptions(org.id),
    assetOptions(org.id),
    teamOptions(org.id),
    listWorkOrders(org.id, { where: eq(workOrders.pmTaskId, task.id), limit: 20 }),
  ]);
  return (
    <>
      <PageHeader title={task.title} back={{ href: "/maintenance", label: "Maintenance" }} />
      <Card className="p-5">
        <TaskForm task={task} locations={locations} assets={assets} team={team} today={today} />
      </Card>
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
