import { automaticVendorSends } from "@/lib/vendor-switch";
import { eventsEnabled } from "@/lib/events-switch";
import {randomUUID} from "node:crypto";
import {updateRequester} from "@/app/actions/requester";
import {Requester,Compose} from "@/components/requester";
import {senderName} from "@/lib/sms-templates";
import {LEGAL} from "@/lib/legal";
import { GroupSummary } from "@/components/nested-list";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { setPin } from "@/app/actions/maps";
import { addComment, updateWorkOrder } from "@/app/actions/work-orders";
import { ActionForm, Submit } from "@/components/action-form";
import { PhotoInput } from "@/components/photo-input";
import { Card, Detail, Field, PageHeader, PriorityBadge, StatusBadge, inputClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { ApprovalCard, PriceGuide } from "@/components/approval-card";
import { DispatchCard } from "@/components/dispatch-card";
import { prettyPhone } from "@/lib/inbox";
import { techsFor } from "@/lib/job-techs";
import { DocumentsCard } from "@/components/documents-card";
import { FocusList } from "@/components/focus-card";
import { WorkOrderFocus } from "@/components/work-order-focus";
import { reporterToText } from "@/lib/done-text";
import { SuggestionList, openSuggestions } from "@/components/suggestion-list";
import { VisitCard } from "@/components/visit-card";
import { visitFor } from "@/lib/visit-requests";
import { PinMap } from "@/components/pin-map";
import { PinPicker } from "@/components/pin-picker";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { tradesFor, PRIORITIES, PRIORITY_LABEL, STATUSES, STATUS_LABEL } from "@/lib/constants";
import { formatDateTime, todayIn } from "@/lib/dates";
import { matchVendors } from "@/lib/dispatch";
import { listMaps } from "@/lib/maps";
import { emailConfigured } from "@/lib/notify";
import { smsConfigured } from "@/lib/sms";
import { priceHistory } from "@/lib/pricing";
import { REMINDER_OPTIONS } from "@/lib/reminders";
import { assetOptions, locationOptions, teamOptions } from "@/lib/queries";
import { WorkLocations } from "@/components/work-locations";

const { workOrders, workOrderEvents, users, assets, vendors, documents, pmTasks, focusItems } = schema;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export default async function WorkOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { org, user, hidden, home } = await requireTab("work-orders");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const db = await getDb();
  const [row] = await db
    .select({ wo: workOrders, asset: assets, vendor: vendors })
    .from(workOrders)
    .leftJoin(assets, and(eq(assets.id, workOrders.assetId),eq(assets.orgId,org.id)))
    .leftJoin(vendors, eq(vendors.id, workOrders.vendorId))
    .where(and(eq(workOrders.id, id), eq(workOrders.orgId, org.id)));
  if (!row) notFound();
  const { wo, asset, vendor } = row;
  const active = wo.status !== "done" && wo.status !== "cancelled";
  const [events, team, locs, vendorOptions, base, history, docs, task, focus, maps] = await Promise.all([
    db
      .select({ e: workOrderEvents, who: users.name })
      .from(workOrderEvents)
      .leftJoin(users, eq(users.id, workOrderEvents.userId))
      .where(eq(workOrderEvents.workOrderId, wo.id))
      .orderBy(asc(workOrderEvents.createdAt)),
    teamOptions(org.id),
    locationOptions(org.id),
    matchVendors(org.id, wo.category, wo.locationId),
    baseUrl(),
    // price guidance matters until a bill comes in
    active && wo.invoiceAmount === null ? priceHistory(wo) : Promise.resolve(null),
    db.select().from(documents).where(eq(documents.workOrderId, wo.id)).orderBy(asc(documents.createdAt)),
    wo.pmTaskId
      ? db.select().from(pmTasks).where(eq(pmTasks.id, wo.pmTaskId)).then((r) => r[0] ?? null)
      : Promise.resolve(null),
    db.select().from(focusItems).where(eq(focusItems.workOrderId, wo.id)).orderBy(asc(focusItems.createdAt)),
    listMaps(org.id),
  ]);
  const invoiceLines = (
    await db
      .select({ l: schema.invoiceLines, unit: schema.assets.name })
      .from(schema.invoiceLines)
      .leftJoin(schema.assets, eq(schema.assets.id, schema.invoiceLines.assetId))
      .where(eq(schema.invoiceLines.workOrderId, wo.id))
      .orderBy(asc(schema.invoiceLines.position))
  ).map((r) => ({ ...r.l, unit: r.unit, units: [] as { id: string; name: string; shareCents: number | null }[] }));
  if (invoiceLines.length) {
    const shares = await db
      .select({ lineId: schema.invoiceLineAssets.lineId, id: schema.assets.id, name: schema.assets.name, shareCents: schema.invoiceLineAssets.shareCents })
      .from(schema.invoiceLineAssets)
      .innerJoin(schema.assets, eq(schema.assets.id, schema.invoiceLineAssets.assetId))
      .where(eq(schema.invoiceLineAssets.workOrderId, wo.id))
      .orderBy(asc(schema.assets.name));
    for (const s of shares) invoiceLines.find((l) => l.id === s.lineId)?.units.push({ id: s.id, name: s.name, shareCents: s.shareCents });
  }
  // an administrator can change which units each invoice line is for
  const allUnits =
    wo.invoiceAmount !== null && user.role === "admin"
      ? (
          await db
            .select({ id: assets.id, name: assets.name, type: assets.category, locationId: assets.locationId })
            .from(assets)
            .where(eq(assets.orgId, org.id))
            .orderBy(asc(assets.name))
        ).map((a) => {
          const l = locs.find((x) => x.id === a.locationId);
          return { id: a.id, name: a.name, type: a.type, building: l ? (l.parentId ? (locs.find((x) => x.id === l.parentId)?.name ?? l.name) : l.name) : "No location set", place: l?.label ?? "" };
        })
      : undefined;
  const pinnedOn = maps.find((m) => m.id === wo.pinMapId);
  const pending = wo.approvalStatus === "pending" && active;
  const techs = await techsFor(wo.id);
  const [waitingOn, visitTasks] = await Promise.all([
    visitFor(wo.id),
    active && !wo.pmTaskId
      ? db.select({ id: pmTasks.id, title: pmTasks.title, nextDueDate: pmTasks.nextDueDate }).from(pmTasks).where(and(eq(pmTasks.orgId, org.id), eq(pmTasks.active, true))).orderBy(asc(pmTasks.title))
      : Promise.resolve([]),
  ]);
  const location = wo.invoiceMultipleLocations ? "Multiple locations" : locs.find((l) => l.id === wo.locationId)?.label;
  const units = await assetOptions(org.id);

  const tellWhenDone = wo.status !== "done" && wo.status !== "cancelled" ? await reporterToText(wo) : null;
  const dispatch = <DispatchCard org={org} wo={wo} vendor={vendor} options={vendorOptions} base={base} emailOn={emailConfigured()} textOn={smsConfigured()} />;
  const noticed = user.role === "admin" ? await openSuggestions(org.id, wo.id) : [];
  return (
    <>
      <PageHeader
        back={{ href: "/work-orders", label: "Work orders" }}
        title={
          <>
            <span className="mr-2 font-mono text-lg font-normal text-slate-400">#{wo.number}</span>
            {wo.title}
          </>
        }
        action={
          <WorkOrderFocus
            key={wo.id}
            id={wo.id}
            number={wo.number}
            title={wo.title}
            total={focus.length}
            remaining={focus.filter(f => !f.done).length}
            maps={maps}
            hint={vendor && wo.vendorToken
              ? `${vendor.name} can see these notes and photos on the job link${automaticVendorSends && active && wo.reminderDays !== null && !wo.reminderSentAt ? " and in the reminder email" : ""}.`
              : "Vendors can see notes and photos when you share this job."}
            context={!active ? "Adding an item won’t reopen this order." : waitingOn ? "This item stays on this order, separate from the recurring visit." : undefined}
          >
            <FocusList items={focus} timezone={org.timezone} maps={maps} />
          </WorkOrderFocus>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={wo.status} />
            <PriorityBadge priority={wo.priority} />
            {location && <span>{location} ·</span>}
            <span>Opened {formatDateTime(wo.createdAt, org.timezone)}</span>
          </span>
        }
      />
      {eventsEnabled && wo.asanaItemId&&user.role==="admin"&&!home&&<details className="mb-4 rounded-xl bg-white p-4">
        <summary className="cursor-pointer font-semibold">Requester updates · {wo.reporterName||wo.reporterContact||wo.reporterEmail||"Add contact"}</summary>
        <Link className="st-link my-3 inline-block text-sm" href={"/events/asana?item="+wo.asanaItemId}>View Asana request ›</Link>
        <details className="mb-3" open={!wo.reporterContact&&!wo.reporterEmail}>
          <summary className="cursor-pointer text-sm">Edit contact</summary>
          <ActionForm action={updateRequester.bind(null,id,"save")} className="space-y-2">
            <Requester key={JSON.stringify([wo.reporterName,wo.reporterContact,wo.reporterEmail,wo.reporterSmsConsent])} name={wo.reporterName||""} phone={wo.reporterContact||""} email={wo.reporterEmail||""} consent={wo.reporterSmsConsent}/>
            <Submit variant="secondary">Save contact</Submit>
          </ActionForm>
        </details>
        {wo.reporterContact&&!wo.reporterSmsConsent&&<p className="text-sm">Text updates need permission from the requester.</p>}
        {(wo.reporterContact&&wo.reporterSmsConsent&&smsConfigured())||(wo.reporterEmail&&emailConfigured())?
          <ActionForm action={updateRequester.bind(null,id,"send")} className="space-y-3">
            <Compose key={JSON.stringify([wo.reporterContact,wo.reporterEmail,wo.reporterSmsConsent])} attempt={randomUUID()} phone={wo.reporterSmsConsent&&smsConfigured()?wo.reporterContact||"":""} email={emailConfigured()?wo.reporterEmail||"":""} sender={senderName(org,LEGAL.brand)} number={wo.number}/>
          </ActionForm>:<p className="text-sm">Add a contact with an enabled messaging channel to send an update.</p>}
      </details>}
      {noticed.length > 0 && (
        <div className="mb-5">
          <SuggestionList items={noticed} linkJob={false} />
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Card className="p-5">
            {asset&&!hidden.includes("assets")&&<Link href={`/assets/${asset.id}`} className="mb-4 flex items-center gap-3 rounded-xl bg-brand-soft p-3 text-brand-dark">
              {asset.photo&&(
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/files/${asset.photo}`} alt="" className="size-14 rounded-lg object-cover"/>
              )}
              <span className="min-w-0 flex-1"><span className="block text-xs font-semibold uppercase tracking-wider text-brand">View equipment</span><strong className="break-words">{asset.name}</strong></span>→
            </Link>}
            {wo.description ? (
              <p className="whitespace-pre-wrap text-sm text-slate-800">{wo.description}</p>
            ) : (
              <p className="text-sm text-slate-500">No details were given.</p>
            )}
            {wo.photos.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {wo.photos.map((p,i) => (
                  <a key={p} className={i===0?"w-full":""} href={`/files/${p}`} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/files/${p}`} alt="Work order photo" className={i===0?"max-h-80 w-full rounded-xl bg-slate-50 object-contain":"size-24 rounded-xl object-cover"} />
                  </a>
                ))}
              </div>
            )}
          </Card>

          {pending ? (
            <ApprovalCard org={org} wo={wo} history={history} options={vendorOptions} admin={user.role === "admin"} />
          ) : !vendor && active ? (
            <details className="st-tree st-branch">
              <GroupSummary icon="vendors" title="Send to a vendor" />
              {dispatch}
            </details>
          ) : dispatch}
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">Update work order</h2>
            <ActionForm
              key={`${wo.status}|${wo.priority}|${wo.assignedToId}|${wo.dueDate}|${wo.category}|${wo.reminderDays}|${wo.title}|${wo.description}|${wo.assetId}|${wo.locationId}`}
              action={updateWorkOrder.bind(null, wo.id)}
              className="space-y-4"
            >
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <Field label="Status">
                <select name="status" defaultValue={wo.status} className={inputClass}>
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>{STATUS_LABEL[s]}</option>
                  ))}
                </select>
              </Field>
              {tellWhenDone && (
                <label className="flex items-start gap-2 text-sm text-slate-700 sm:col-span-2 xl:col-span-3 xl:order-last" data-text-reporter>
                  <input type="checkbox" name="textReporter" defaultChecked className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                  <span>
                    Text {tellWhenDone.name ?? tellWhenDone.phone} when this is marked done
                    <span className="block text-xs text-slate-500">They {wo.source === "text" ? "texted this in" : "asked for text updates"}. Untick to close it quietly.</span>
                  </span>
                </label>
              )}
              <Field label="Priority">
                <select name="priority" defaultValue={wo.priority} className={inputClass}>
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>
                  ))}
                </select>
              </Field>
              <Field label="Trade">
                <select name="category" defaultValue={wo.category ?? ""} className={inputClass}>
                  <option value="">Not set</option>
                  {tradesFor(org).map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label="Assigned to">
                <select name="assignedToId" defaultValue={wo.assignedToId ?? ""} className={inputClass}>
                  <option value="">Unassigned</option>
                  {team.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Due date">
                <input name="dueDate" type="date" defaultValue={wo.dueDate ?? ""} className={inputClass} />
              </Field>
              <Field
                label={automaticVendorSends ? "Remind the vendor" : "Vendor reminder date"}
                hint={wo.reminderSentAt
                  ? `Sent ${formatDateTime(wo.reminderSentAt, org.timezone)}`
                  : automaticVendorSends ? undefined : "For planning only. Send reminders manually."}
              >
                <select name="reminderDays" defaultValue={wo.reminderDays?.toString() ?? ""} className={inputClass}>
                  {REMINDER_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </Field>
              </div>
              <details>
                <GroupSummary compact icon="settings" title="Edit title, details, equipment and location" />
                <div data-wo-about className="mt-3 space-y-4">
                  <Field label="Title">
                    <input name="title" required maxLength={200} defaultValue={wo.title} className={inputClass} />
                  </Field>
                  <Field label="Details">
                    <textarea name="description" rows={3} maxLength={5000} defaultValue={wo.description ?? ""} className={inputClass} />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Unit" hint="The equipment this job is for. Its history and costs show on the unit's page.">
                      <select name="assetId" defaultValue={wo.assetId ?? ""} className={inputClass}>
                        <option value="">None</option>
                        {asset && !units.some((u) => u.id === asset.id) && <option value={asset.id}>{asset.name} (retired)</option>}
                        {units.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <WorkLocations locations={locs} initial={wo.locationId ?? ""} editing />
                  </div>
                </div>
              </details>
              <Submit>Save changes</Submit>
            </ActionForm>
            {active && !waitingOn && !wo.pmTaskId && <VisitCard workOrderId={wo.id} tasks={visitTasks} waiting={null} />}
          </Card>
          {waitingOn && <VisitCard workOrderId={wo.id} tasks={visitTasks} waiting={{ task: waitingOn.task, done: waitingOn.focus.done }} />}

          {techs.length > 0 && (
            <Card className="p-5">
              <div data-techs>
                <h2 className="font-semibold text-slate-900">Technician on this job</h2>
                <ul className="mt-2 space-y-1 text-sm text-slate-700">
                  {techs.map((t) => (
                    <li key={t.id}>
                      <span className="font-medium text-slate-900">{t.name}</span>
                      {t.phone && <> · <a href={`tel:+${t.phone}`} className="text-brand hover:underline">{prettyPhone(t.phone)}</a></>}
                      {t.email && <> · {t.email}</>}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-slate-500">Listed by the vendor. They were sent the details and asked for pictures when the work is done.</p>
              </div>
            </Card>
          )}
          {!pending && active && wo.invoiceAmount === null && history && (
            <Card className="p-5">
              <h2 className="mb-3 font-semibold text-slate-900">Past pricing</h2>
              <PriceGuide history={history} timezone={org.timezone} />
            </Card>
          )}
          {maps.length > 0 && (active || pinnedOn) && (
            <Card className="p-5">
              <h2 className="mb-3 font-semibold text-slate-900">On the map</h2>
              {active ? (
                <ActionForm key={`${wo.pinMapId}|${wo.pinX}|${wo.pinY}`} action={setPin.bind(null, "workOrder", wo.id)} className="space-y-3">
                  <PinPicker maps={maps} initial={wo} open={!!pinnedOn} />
                  <Submit variant="secondary" className="w-full">Save pin</Submit>
                </ActionForm>
              ) : (
                pinnedOn && (
                  <PinMap
                    src={`/files/${pinnedOn.image}`}
                    name={pinnedOn.name}
                    pins={[{ n: wo.number, x: wo.pinX ?? 0.5, y: wo.pinY ?? 0.5, title: wo.title, waiting: true }]}
                  />
                )
              )}
            </Card>
          )}
          <DocumentsCard wo={wo} docs={docs} lines={invoiceLines} allUnits={allUnits} allRooms={allUnits ? locs.map((l) => ({ id: l.id, label: l.label, building: l.parentId ? (locs.find((x) => x.id === l.parentId)?.name ?? l.name) : l.name })) : undefined} roomNames={Object.fromEntries(locs.map((l) => [l.id, l.name]))} needsReport={!!task?.requiresDocument && active} today={todayIn(org.timezone)} />
        </div>

        <div className="min-w-0 space-y-6">
          {(location || asset || wo.source === "public" || wo.source === "text" || wo.pmTaskId || wo.completedAt) && (
            <Card className="p-5">
              <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
                <Detail label="Location">{location}</Detail>
                <Detail label="Equipment">
                  {asset && (
                    <Link href={`/assets/${asset.id}`} className="font-medium text-brand hover:underline">
                      {asset.name}
                    </Link>
                  )}
                </Detail>
                {(wo.source === "public" || (wo.source === "text" && (wo.reporterName || wo.reporterContact))) && (
                  <Detail label="Reported by">
                    {wo.reporterName || "Not given"}
                    {wo.reporterContact && <span className="block text-slate-600">{wo.reporterContact}</span>}
                    {wo.reporterSmsConsent && <span className="block text-xs font-medium text-emerald-700">Agreed to text updates</span>}
                  </Detail>
                )}
                {wo.pmTaskId && (
                  <Detail label="From schedule">
                    <Link href={`/maintenance/${wo.pmTaskId}`} className="font-medium text-brand hover:underline">
                      View recurring task
                    </Link>
                  </Detail>
                )}
                {wo.completedAt && <Detail label="Completed">{formatDateTime(wo.completedAt, org.timezone)}</Detail>}
              </dl>
            </Card>
          )}
          <section>
            <h2 className="mb-2 font-semibold text-slate-900">Activity</h2>
            <Card className="divide-y divide-slate-100">
              {events.map(({ e, who }) => (
                <div key={e.id} className="relative ml-5 border-l border-emerald-200 py-4 pl-5 pr-4 before:absolute before:-left-1.5 before:top-5 before:size-3 before:rounded-full before:bg-brand before:ring-4 before:ring-white">
                  <p className="text-xs text-slate-500">
                    {who ?? (e.type === "vendor" ? "Vendor" : e.type === "created" && wo.source !== "staff" ? "System" : "Someone")} ·{" "}
                    {formatDateTime(e.createdAt, org.timezone)}
                  </p>
                  <p className={`mt-0.5 whitespace-pre-wrap text-sm ${e.type === "comment" ? "text-slate-900" : "text-slate-600"}`}>
                    {e.body ?? "Opened this work order"}
                  </p>
                </div>
              ))}
              <div className="p-4">
                <ActionForm key={events.length} action={addComment.bind(null, wo.id)} className="space-y-3">
                  <textarea id="note-body" name="body" rows={2} placeholder="Add a note…" aria-label="Add a note" className={inputClass} />
                  <div className="flex flex-wrap items-center gap-3">
                    <PhotoInput name="photos" />
                    <Submit variant="secondary">Add note</Submit>
                  </div>
                </ActionForm>
              </div>
            </Card>
          </section>
        </div>
      </div>
    </>
  );
}
