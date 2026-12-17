import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { acceptSuggestion, dismissSuggestion } from "@/app/actions/suggestions";
import { getDb, schema } from "@/db";
import type { Suggestion } from "@/db/schema";
import { ACTIVE_STATUSES } from "@/lib/constants";
import { formatDate } from "@/lib/dates";
import { ActionForm, Submit } from "./action-form";
import { Card } from "./ui";

const { suggestions, workOrders } = schema;

const DO: Partial<Record<Suggestion["kind"], (s: Suggestion) => string>> = {
  priority: (s) => `Make it ${s.data.priority === "urgent" ? "urgent" : "high priority"}`,
  visit: () => "Put it on that visit",
  duplicate: (s) => `Close as a repeat of #${s.data.otherNumber}`,
};
// a report note only has something to apply when the due date would move
const doReport = (s: Suggestion) => (s.kind === "report" && s.data.nextDueDate ? `Set the next due date to ${formatDate(s.data.nextDueDate)}` : undefined);
const LABEL: Record<Suggestion["kind"], string> = {
  priority: "Request",
  visit: "Request",
  duplicate: "Request",
  bill_duplicate: "Invoice",
  bill_high: "Invoice",
  bill_over_limit: "Invoice",
  bill_warranty: "Invoice",
  report: "Inspection",
};

export async function openSuggestions(orgId: string, workOrderId?: string, limit = 200): Promise<Suggestion[]> {
  const db = await getDb();
  const rows = await db
    .select({ s: suggestions, status: workOrders.status })
    .from(suggestions)
    .innerJoin(workOrders, eq(workOrders.id, suggestions.workOrderId))
    .where(and(eq(suggestions.orgId, orgId), eq(suggestions.status, "open"), workOrderId ? eq(suggestions.workOrderId, workOrderId) : undefined))
    .orderBy(desc(suggestions.createdAt))
    .limit(limit);
  // a note about sorting a request is moot once the request is closed; notes about bills stay
  return rows.filter((r) => r.s.kind.startsWith("bill_") || r.s.kind === "report" || ACTIVE_STATUSES.includes(r.status)).map((r) => r.s);
}

/** Notes waiting on a person, each with what accepting it would do. */
export function SuggestionList({ items, linkJob = true }: { items: Suggestion[]; linkJob?: boolean }) {
  return (
    <div className="space-y-2" data-suggestions>
      {items.map((s) => {
        const act = DO[s.kind]?.(s) ?? doReport(s);
        return (
          <div key={s.id} data-suggestion={s.kind}>
            <Card className="border-amber-300 bg-amber-50/60 p-3.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">
                {LABEL[s.kind]} · {s.madeBy === "ai" ? "read by AI, check it" : "spotted by Steward"}
              </p>
              <p className="mt-0.5 font-semibold text-slate-900">{s.title}</p>
              {s.detail && <p className="mt-0.5 text-sm text-slate-700">{s.detail}</p>}
              <div className="mt-2.5 flex flex-wrap items-start gap-2">
                {act && (
                  <ActionForm action={acceptSuggestion.bind(null, s.id)}>
                    <Submit className="!py-1.5">{act}</Submit>
                  </ActionForm>
                )}
                {linkJob && (
                  <Link href={`/work-orders/${s.workOrderId}`} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                    Open {LABEL[s.kind] === "Request" ? "it" : "the job"}
                  </Link>
                )}
                {s.data.otherId && (
                  <Link href={`/work-orders/${s.data.otherId}`} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                    Open #{s.data.otherNumber}
                  </Link>
                )}
                <ActionForm action={dismissSuggestion.bind(null, s.id)}>
                  <Submit variant="secondary" className="!py-1.5">
                    {act ? "No, leave it" : "Looked at it"}
                  </Submit>
                </ActionForm>
              </div>
            </Card>
          </div>
        );
      })}
    </div>
  );
}
