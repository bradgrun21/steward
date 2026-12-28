import { automaticVendorSends } from "@/lib/vendor-switch";
import Link from "next/link";
import { approveWorkOrder, rejectWorkOrder } from "@/app/actions/approvals";
import type { Organization, WorkOrder } from "@/db/schema";
import type { VendorMatch } from "@/lib/dispatch";
import type { PriceHistory } from "@/lib/pricing";
import { ActionForm, Submit } from "./action-form";
import { Card, Field, inputClass } from "./ui";

const money = (n: number) => `$${n.toLocaleString("en-US")}`;

/** What similar work cost before. Shown beside the approval decision. */
export function PriceGuide({ history, timezone }: { history: PriceHistory; timezone: string }) {
  if (!history) {
    return (
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
        No past invoices for similar work yet. Pricing history builds up as vendors complete jobs.
      </p>
    );
  }
  return (
    <div>
      <div className="rounded-lg bg-brand-soft px-3 py-2">
        <p className="text-xs font-medium uppercase tracking-wide text-brand-dark">Similar work has cost</p>
        <p className="text-lg font-bold text-brand-dark">
          {history.low === history.high ? money(history.typical) : `${money(history.low)} to ${money(history.high)}`}
        </p>
        {history.jobs.length > 1 && (
          <p className="text-xs text-slate-600">
            Typically {money(history.typical)}, from {history.jobs.length} past invoices
          </p>
        )}
      </div>
      <ul className="mt-2 divide-y divide-slate-100">
        {history.jobs.map((j) => (
          <li key={j.id} className="py-2">
            <div className="flex items-baseline justify-between gap-3">
              <Link href={`/work-orders/${j.id}`} className="line-clamp-2 min-w-0 text-sm font-medium text-slate-900 hover:underline">
                {j.title}
              </Link>
              <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{money(j.amount)}</span>
            </div>
            <p className="truncate text-xs text-slate-500">
              {[
                j.completedAt?.toLocaleDateString("en-US", { timeZone: timezone, month: "short", year: "numeric" }),
                j.vendor,
                j.reasons.join(", ").toLowerCase(),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ApprovalCard({
  org,
  wo,
  history,
  options,
  admin,
}: {
  org: Organization;
  wo: WorkOrder;
  history: PriceHistory;
  options: VendorMatch[];
  admin: boolean;
}) {
  // Suggest a limit a little above what this kind of job usually costs.
  const suggested = history ? Math.ceil((history.typical * 1.15) / 25) * 25 : (org.defaultNte ?? "");
  return (
    <Card className="border-amber-300 p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-slate-900">Approval</h2>
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Needs approval</span>
      </div>
      <div className="mt-3">
        <PriceGuide history={history} timezone={org.timezone} />
      </div>
      {admin ? (
        <>
          <ActionForm action={approveWorkOrder.bind(null, wo.id)} className="mt-4 space-y-3 border-t border-slate-100 pt-4">
            <Field
              label="Not to exceed ($)"
              hint={history ? "Suggested from past invoices, with a little headroom." : "The vendor must ask before going over this."}
            >
              <input name="nte" inputMode="numeric" defaultValue={suggested} className={inputClass} />
            </Field>
            <Field
              label="Send to"
              hint={!automaticVendorSends
                ? "Choosing a vendor sends the work order when you approve it."
                : options[0]?.suggested ? "Suggested vendors match this job's trade and site." : undefined}
            >
              <select name="vendorId" defaultValue={automaticVendorSends && options[0]?.suggested ? options[0].id : ""} className={inputClass}>
                <option value="">Don&apos;t send yet</option>
                {options.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                    {v.suggested ? " (suggested)" : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Submit className="w-full">Approve</Submit>
          </ActionForm>
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-slate-600">Don&apos;t approve</summary>
            <ActionForm action={rejectWorkOrder.bind(null, wo.id)} className="mt-2 space-y-2">
              <input name="reason" maxLength={500} placeholder="Reason (optional)" aria-label="Reason" className={inputClass} />
              <Submit variant="secondary" confirm="Mark this work order as not approved? It will be cancelled.">
                Don&apos;t approve
              </Submit>
            </ActionForm>
          </details>
        </>
      ) : (
        <p className="mt-3 text-sm text-slate-600">Waiting for a manager to approve this before it goes to a vendor.</p>
      )}
    </Card>
  );
}
