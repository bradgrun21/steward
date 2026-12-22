import type { BriefItem, BriefSection } from "./brief-rules";
import { PRIORITY_LABEL, STATUS_LABEL } from "./constants";
import type { WorkOrderRow } from "./work-order-list";

export type TodayAttention = {
  title: string;
  detail: string;
  href: string;
  kind: "urgent" | "approval" | "review" | "stuck" | "invoice" | "message" | "suggestion";
};

type PriorityRow = {
  wo: Pick<WorkOrderRow["wo"], "id" | "number" | "title" | "status" | "priority">;
  location: string | null;
};

function briefAction({ text, href }: BriefItem, stuck: boolean, suggestions: number): TodayAttention | null {
  if (href === "/needs-you") {
    // The brief count can include suggestions about requests that have since closed.
    if (!suggestions) return null;
    return { href, kind: "suggestion", title: `${suggestions} Steward suggestion${suggestions === 1 ? "" : "s"}`, detail: "Review requests and bill checks" };
  }
  if (href === "/invoices/upload") return { href, kind: "invoice", title: text.replace(/ to go through$/, ""), detail: "Check invoice details" };
  if (href === "/messages") return { href, kind: "message", title: text, detail: "Open messages" };

  // Brief job lines end in a reason. Preserve colons inside the job title.
  const split = text.lastIndexOf(": ");
  const title = split < 0 ? text : text.slice(0, split);
  const reason = split < 0 ? "" : text.slice(split + 2);
  if (stuck) return { href, kind: "stuck", title, detail: reason || "Follow up on this order" };
  if (reason === "needs your approval") return { href, kind: "approval", title, detail: "Needs approval" };
  return { href, kind: "review", title, detail: reason || "Review completed work" };
}

export function todayAttention(priority: PriorityRow[], brief: Pick<BriefSection, "key" | "items">[], suggestions: number): TodayAttention[] {
  const actions = new Map<string, TodayAttention>();
  for (const key of ["waiting", "stuck"]) {
    for (const item of brief.find((section) => section.key === key)?.items ?? []) {
      if (actions.has(item.href)) continue;
      const action = briefAction(item, key === "stuck", suggestions);
      if (action) actions.set(action.href, action);
    }
  }

  // Keep the reason a priority order needs attention without listing it twice.
  const first = priority.map(({ wo, location }) => {
    const href = `/work-orders/${wo.id}`;
    const status = actions.get(href)?.detail ?? STATUS_LABEL[wo.status];
    actions.delete(href);
    const detail = [PRIORITY_LABEL[wo.priority], status, location].filter(Boolean).join(" · ");
    return { href, kind: "urgent" as const, title: `#${wo.number} ${wo.title}`, detail };
  });
  return [...first, ...actions.values()];
}
