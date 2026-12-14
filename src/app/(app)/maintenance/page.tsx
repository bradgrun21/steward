import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { Card, Empty, PageHeader, Tag, buttonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { describeInterval, dueLabel, formatDate, todayIn } from "@/lib/dates";
import { generateDueMaintenance } from "@/lib/work-orders";

export const metadata = { title: "Maintenance" };

const { pmTasks, assets, users } = schema;

export default async function MaintenancePage() {
  const { org } = await requireTab("maintenance");
  await generateDueMaintenance(org, await baseUrl());
  const db = await getDb();
  const today = todayIn(org.timezone);
  const rows = await db
    .select({ t: pmTasks, asset: assets.name, assignee: users.name })
    .from(pmTasks)
    .leftJoin(assets, eq(assets.id, pmTasks.assetId))
    .leftJoin(users, eq(users.id, pmTasks.assignedToId))
    .where(eq(pmTasks.orgId, org.id))
    .orderBy(asc(pmTasks.nextDueDate));

  return (
    <>
      <PageHeader
        title="Maintenance schedule"
        subtitle="Recurring tasks open a work order automatically shortly before they're due."
        action={<Link href="/maintenance/new" className={buttonClass}>Add task</Link>}
      />
      {rows.length === 0 ? (
        <Empty title="No recurring tasks yet">
          Good first ones: HVAC filters, fire extinguisher checks, backflow testing, gutter cleaning.
        </Empty>
      ) : (
        <Card className="divide-y divide-slate-100 overflow-hidden">
          {rows.map(({ t, asset, assignee }) => (
            <Link key={t.id} href={`/maintenance/${t.id}`} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-slate-50">
              <div className="min-w-0">
                <p className={`truncate font-semibold ${t.active ? "text-slate-900" : "text-slate-400"}`}>{t.title}</p>
                <p className="truncate text-sm text-slate-500">
                  {[describeInterval(t.intervalValue, t.intervalUnit), asset, assignee].filter(Boolean).join(" · ")}
                </p>
              </div>
              <div className="shrink-0 text-right">
                {t.active ? (
                  <>
                    <p className="text-sm font-medium text-slate-900">{formatDate(t.nextDueDate)}</p>
                    <p className={`text-xs ${t.nextDueDate < today ? "font-semibold text-red-700" : "text-slate-500"}`}>
                      {dueLabel(t.nextDueDate, today)}
                    </p>
                  </>
                ) : (
                  <Tag>Paused</Tag>
                )}
              </div>
            </Link>
          ))}
        </Card>
      )}
    </>
  );
}
