import { notFound } from "next/navigation";
import Link from "next/link";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { addTaskFiles, deleteTask } from "@/app/actions/maintenance";
import { ActionForm, Submit } from "@/components/action-form";
import { fileInputClass } from "@/components/documents-card";
import { FocusCard } from "@/components/focus-card";
import { SuggestionList, openSuggestions } from "@/components/suggestion-list";
import { TaskForm } from "@/components/task-form";
import { WorkOrderList } from "@/components/work-order-list";
import { Card, Field, PageHeader, inputClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { isUuid } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { ACTIVE_STATUSES } from "@/lib/constants";
import { formatDate, formatDateTime, todayIn } from "@/lib/dates";
import { dollars } from "@/lib/money";
import { listMaps } from "@/lib/maps";
import { assetOptions, locationOptions, teamOptions, vendorOptions } from "@/lib/queries";
import { listWorkOrders } from "@/lib/work-order-list";
import { tradesFor } from "@/lib/constants";

export const metadata = { title: "Recurring task" };

const { pmTasks, workOrders, focusItems, documents } = schema;

const KIND = { invoice: "Invoice", report: "Inspection report", other: "File" } as const;

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { org, user } = await requireTab("maintenance", "compliance");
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
  // every visit this has had, with the paperwork filed on each
  const visits = await db
    .select()
    .from(workOrders)
    .where(and(eq(workOrders.orgId, org.id), eq(workOrders.pmTaskId, task.id)))
    .orderBy(desc(workOrders.createdAt))
    .limit(40);
  const docs = visits.length
    ? await db
        .select()
        .from(documents)
        .where(and(eq(documents.orgId, org.id), inArray(documents.workOrderId, visits.map((v) => v.id))))
        .orderBy(desc(documents.createdAt))
    : [];
  const filed = visits.map((v) => ({ v, docs: docs.filter((d) => d.workOrderId === v.id) })).filter((x) => x.docs.length || x.v.invoiceAmount !== null);
  const day = (d: Date) => formatDateTime(d, org.timezone).split(",").slice(0, 2).join(",");
  const visitLabel = (v: (typeof visits)[number]) =>
    `#${v.number} · ${ACTIVE_STATUSES.includes(v.status) ? "open now" : v.status === "done" ? `done ${day(v.completedAt ?? v.createdAt)}` : `cancelled ${day(v.createdAt)}`}`;
  const notes = user.role === "admin" ? (await openSuggestions(org.id)).filter((n) => n.kind === "report" && n.data.pmTaskId === task.id) : [];
  const openVisit = visits.find((v) => ACTIVE_STATUSES.includes(v.status));
  return (
    <>
      <PageHeader title={task.title} back={{ href: "/upkeep", label: "Recurring work" }} />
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
      <div className="mt-6" id="files">
        <Card className="p-5">
          <div data-task-files>
            <h2 className="font-semibold text-slate-900">{task.compliance ? "Inspection reports and invoices" : "Invoices and files"}</h2>
            <p className="mt-1 text-sm text-slate-600">
              Kept on the work order for each visit, so they show here and on that work order.
            </p>
            {notes.length > 0 && (
              <div className="mt-3" data-report-notes>
                <SuggestionList items={notes} />
              </div>
            )}
            {filed.length > 0 && (
              <ul className="mt-3 divide-y divide-slate-100 border-y border-slate-100">
                {filed.map(({ v, docs }) => (
                  <li key={v.id} className="py-2.5" data-visit={v.number}>
                    <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                      <Link href={`/work-orders/${v.id}`} className="font-medium text-slate-900 hover:underline">
                        Work order {visitLabel(v)}
                      </Link>
                      {v.invoiceAmount !== null && (
                        <span className="text-slate-700">
                          Invoice {dollars(v.invoiceCents ?? v.invoiceAmount * 100)}
                          {v.invoiceNumber && ` · ${v.invoiceNumber}`}
                          {v.invoiceDate && ` · ${formatDate(v.invoiceDate)}`}
                        </span>
                      )}
                    </p>
                    {docs.map((d) => (
                      <a key={d.id} href={`/docs/${d.id}`} target="_blank" rel="noreferrer" className="mt-1 flex items-baseline gap-2 text-sm">
                        <span className="min-w-0 truncate font-medium text-brand hover:underline">{d.filename}</span>
                        <span className="shrink-0 text-xs text-slate-500">{KIND[d.kind]}{d.byVendor && " · from vendor"}</span>
                      </a>
                    ))}
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4">
              <h3 className="text-sm font-semibold text-slate-900">
                {task.compliance ? "Add a report, invoice or file" : "Add an invoice or file"}
              </h3>
              <ActionForm action={addTaskFiles.bind(null, task.id)} className="mt-3 space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="What is it?">
                    <select name="kind" defaultValue={task.compliance ? "report" : "invoice"} className={inputClass}>
                      <option value="report">Inspection report</option>
                      <option value="invoice">Invoice</option>
                      <option value="other">Other file</option>
                    </select>
                  </Field>
                  <Field label="Which visit?">
                    <select name="visit" defaultValue={openVisit?.id ?? "new"} className={inputClass}>
                      {openVisit && <option value={openVisit.id}>Work order {visitLabel(openVisit)}</option>}
                      <option value="new">A new visit (makes a work order)</option>
                      {visits
                        .filter((v) => v.id !== openVisit?.id)
                        .slice(0, 12)
                        .map((v) => (
                          <option key={v.id} value={v.id}>Work order {visitLabel(v)}</option>
                        ))}
                    </select>
                  </Field>
                </div>
                <Field label="Files" hint="PDFs or photos, up to 10 at a time, 15 MB each.">
                  <input name="file" type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" className={fileInputClass} />
                </Field>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <Field label="Invoice total ($)">
                    <input name="amount" inputMode="decimal" className={inputClass} />
                  </Field>
                  <Field label="Invoice number">
                    <input name="invoiceNumber" maxLength={60} className={inputClass} />
                  </Field>
                  <Field label="Invoice date">
                    <input name="invoiceDate" type="date" max={today} className={inputClass} />
                  </Field>
                </div>
                <p className="text-xs text-slate-500">The invoice boxes are only used when you choose Invoice.</p>
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input type="checkbox" name="finished" defaultChecked={task.compliance} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                  <span>
                    <span className="font-medium">This visit is finished</span>
                    <span className="block text-xs text-slate-500">Closes its work order and moves the next due date forward. Leave it off to only file the paperwork.</span>
                  </span>
                </label>
                <Submit variant="secondary">Save</Submit>
              </ActionForm>
            </div>
          </div>
        </Card>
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
