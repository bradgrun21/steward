import Link from "next/link";
import { and, desc, eq, gte, isNotNull, isNull, ne, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatDateTime } from "@/lib/dates";

/** Completed vendor work is still worth following until the invoice is filed.
 * An estimate or filed proposal does not clear this list. */
export async function AwaitingInvoices({ orgId, zone }: { orgId: string; zone: string }) {
  const db = await getDb();
  const { workOrders: w, contractorReplies: r, vendors: v, documents: d } = schema;
  const pending = and(eq(w.orgId, orgId), ne(w.status, "cancelled"), isNotNull(w.vendorId),
    isNull(w.invoiceCents), isNull(w.invoiceAmount));
  const [jobs, replies, files] = await Promise.all([
    db.select({ id: w.id, number: w.number, title: w.title, name: v.name, closed: w.completedAt,
      status: w.status, completed: w.vendorStatus })
      .from(w).innerJoin(v, and(eq(v.id, w.vendorId), eq(v.orgId, orgId))).where(pending),
    db.select({ id: w.id, result: r.verification, at: r.receivedAt }).from(r).innerJoin(w, eq(w.id, r.workOrderId))
      .where(and(pending, eq(r.orgId, orgId), isNotNull(r.verification),
        or(isNull(w.dispatchedAt), gte(r.receivedAt, w.dispatchedAt))))
      .orderBy(desc(r.receivedAt), desc(r.id)),
    db.select({ id: w.id }).from(d).innerJoin(w, eq(w.id, d.workOrderId))
      .where(and(pending, eq(d.orgId, orgId), eq(d.kind, "invoice"))),
  ]);
  const filed = new Set(files.map(f => f.id));
  const latest = new Map(replies.reverse().map(r => [r.id, r]));
  const waiting = jobs.flatMap(job => {
    const result = latest.get(job.id);
    if (filed.has(job.id) || result?.result === "unresolved") return [];
    if (result?.result !== "verified" && job.status !== "done" && job.completed !== "completed") return [];
    return [{ ...job, since: job.closed ?? result?.at }];
  }).sort((a, b) => (a.since?.getTime() ?? Infinity) - (b.since?.getTime() ?? Infinity));
  if (!waiting.length) return null;
  return (
    <details className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
      <summary className="cursor-pointer font-semibold">Awaiting invoice · {waiting.length}</summary>
      <p className="my-2 text-slate-600">These jobs have no recorded invoice. Check the invoice inbox before following up.</p>
      <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
        {waiting.map(job => (
          <li key={job.id}>
            <Link href={`/work-orders/${job.id}`} className="block py-2 hover:underline">
              <span className="block font-medium text-brand">#{job.number} · {job.title}</span>
              <span className="text-slate-600">{job.name}{job.since && " · Since " + formatDateTime(job.since, zone)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
