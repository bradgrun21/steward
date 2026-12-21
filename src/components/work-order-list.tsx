import Link from "next/link";
import { ACTIVE_STATUSES, PRIORITY_LABEL, STATUS_LABEL } from "@/lib/constants";
import { dueLabel } from "@/lib/dates";
import type { WorkOrderRow } from "@/lib/work-order-list";
import { Icon, type IconName } from "./icon";

const trade: Record<string, IconName> = {
  HVAC: "hvac",
  Plumbing: "water",
  Electrical: "power",
  "Fire & life safety": "safety",
  Roofing: "home",
  Grounds: "grounds",
  Kitchen: "equipment",
};

// Keep one prominent status per row. Preserve the underlying status in the list details.
function state({ wo, visit }: WorkOrderRow) {
  if (ACTIVE_STATUSES.includes(wo.status)) {
    if (wo.approvalStatus === "pending") return ["Needs approval", "waiting"];
    if (wo.vendorStatus === "declined") return ["Vendor declined", "danger"];
    if (wo.vendorStatus === "completed") return ["Ready for review", "done"];
    if (visit) return ["On a visit", "waiting"];
    if (wo.vendorStatus === "sent") return ["Waiting for vendor", "waiting"];
    if (wo.source === "public" && wo.status === "open" && !wo.vendorStatus) return ["New report", "open"];
  }
  return [STATUS_LABEL[wo.status], wo.status];
}

export function WorkOrderList({
  rows,
  today,
  summary = false,
}: {
  rows: WorkOrderRow[];
  today: string;
  summary?: boolean;
}) {
  return (
    <div className={summary ? "st-orders st-compact" : "st-orders st-full"}>
      {rows.map((row) => {
        const { wo, assignee, asset, vendor, location } = row;
        const active = ACTIVE_STATUSES.includes(wo.status);
        const priority = wo.priority === "high" || wo.priority === "urgent";
        const [label, tone] = state(row);
        const owner = vendor || assignee || (active ? "Unassigned" : null);
        const details = [
          `#${wo.number}`,
          location,
          summary ? !location && (asset || owner) : asset,
          !summary && owner,
          !summary && label !== STATUS_LABEL[wo.status] && STATUS_LABEL[wo.status],
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <Link key={wo.id} href={`/work-orders/${wo.id}`} className="st-order">
            {wo.photos[0] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/files/${wo.photos[0]}`} alt="" loading="lazy" className="st-trade" />
            ) : (
              <span className="st-trade">
                <Icon name={trade[wo.category ?? ""] ?? "upkeep"} />
              </span>
            )}
            <div className="st-order-body">
              <h3>{wo.title}</h3>
              <div className="st-order-meta">
                {priority && (
                  <span className="st-priority" data-priority={wo.priority}>
                    <Icon name="flag" className="size-3.5" />
                    {PRIORITY_LABEL[wo.priority]}
                  </span>
                )}
                <span title={details}>{details}</span>
              </div>
            </div>
            <div className="st-order-state">
              <span className="st-status" data-tone={tone}>
                {label}
              </span>
              {active && wo.dueDate && (
                <time dateTime={wo.dueDate} data-late={wo.dueDate < today || undefined}>
                  {dueLabel(wo.dueDate, today)}
                </time>
              )}
            </div>
          </Link>
        );
      })}
    </div>
  );
}
