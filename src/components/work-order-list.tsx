import Link from "next/link";
import { ACTIVE_STATUSES } from "@/lib/constants";
import { dueLabel } from "@/lib/dates";
import type { WorkOrderRow } from "@/lib/work-order-list";
import { Card, PriorityBadge, StatusBadge, Tag } from "./ui";

export function WorkOrderList({ rows, today }: { rows: WorkOrderRow[]; today: string }) {
  return (
    <Card className="divide-y divide-slate-100 overflow-hidden">
      {rows.map(({ wo, assignee, asset, vendor, location, visit }) => {
        const active = ACTIVE_STATUSES.includes(wo.status);
        const overdue = active && wo.dueDate !== null && wo.dueDate < today;
        return (
          <Link key={wo.id} href={`/work-orders/${wo.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
            {wo.photos[0]&&(
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/files/${wo.photos[0]}`} alt="" loading="lazy" className="size-12 shrink-0 rounded-xl object-cover"/>
            )}
            <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1 basis-36">
                <p className="line-clamp-2 font-semibold text-slate-900 sm:line-clamp-1">
                  <span className="mr-2 font-mono text-xs font-normal text-slate-400">#{wo.number}</span>
                  {wo.title}
                </p>
                <p className="mt-0.5 truncate text-sm text-slate-500">
                  {[location, asset, vendor ? `Vendor: ${vendor}` : assignee ? `Assigned to ${assignee}` : active ? "Unassigned" : null]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <div className="flex gap-1">
                  <PriorityBadge priority={wo.priority} />
                  <StatusBadge status={wo.status} />
                </div>
                {active && wo.dueDate && (
                  <span className={`text-xs ${overdue ? "font-semibold text-red-700" : "text-slate-500"}`}>
                    {dueLabel(wo.dueDate, today)}
                  </span>
                )}
                {wo.source === "public" && wo.status === "open" && !wo.vendorStatus && wo.approvalStatus !== "pending" && <Tag>New report</Tag>}
                {active && wo.approvalStatus === "pending" && (
                  <span className="inline-flex items-center whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                    Needs approval
                  </span>
                )}
                {active && wo.vendorStatus === "completed" && <Tag>Ready for review</Tag>}
                {active && wo.vendorStatus === "declined" && <Tag>Vendor declined</Tag>}
                {active && wo.vendorStatus === "sent" && <Tag>Waiting for vendor</Tag>}
                {active && visit && <Tag>On a visit</Tag>}
              </div>
            </div>
          </Link>
        );
      })}
    </Card>
  );
}
