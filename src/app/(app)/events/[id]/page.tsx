import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { ReactNode } from "react";
import { getDb, schema } from "@/db";
import type { EventTask } from "@/db/schema";
import { requireTab } from "@/lib/auth";
import { schedule } from "@/lib/event-plans";
import { campusFor, eventDay, readiness } from "@/lib/event-rules";
import { teamOptions, locationOptions } from "@/lib/queries";
import { formatDateTime, formatDate } from "@/lib/dates";
import { STATUS_LABEL } from "@/lib/constants";
import { GroupSummary } from "@/components/nested-list";
import type { IconName } from "@/components/icon";
import { inputClass, Field } from "@/components/ui";
import { ActionForm, Submit } from "@/components/action-form";
import { updateEvent } from "@/app/actions/events";

export const metadata = { title: "Event plan" };

function section(icon: IconName, title: string, summary: string, children: ReactNode, count?: number, open = false, id?: string) {
  return <details className="st-branch scroll-mt-24" open={open} id={id}>
    <GroupSummary icon={icon} title={title} summary={summary} count={count} />
    <div className="st-contents space-y-3 p-4 sm:px-6">{children}</div>
  </details>;
}

export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  const { org, user, hidden, home } = await requireTab("calendar");
  const { id } = await params;
  const { plans, events, tasks, tasksByPlan, current, byKey } = await schedule(org.id);
  const saved = plans.find(p => p.id === id);
  const event = saved ? current.get(saved.key) : events.find(e => e.id === id);
  const plan = saved ?? (event ? byKey.get(event.key) : undefined);
  const record = event ?? plan;
  if (!record) notFound();
  const d = plan?.details ?? {};
  const key = record.key;
  const jobs = tasksByPlan.get(plan?.id ?? "") ?? [];
  const canOrder = !hidden.includes("work-orders");
  const db = await getDb();
  const a = schema.asanaItems;
  const sources = jobs.length ? await db.select({ id:a.id, task:a.taskId, notes:sql<string>`${a.data}->>'notes'`, completed:sql<boolean>`(${a.data}->>'completed')::boolean` })
    .from(a).where(and(eq(a.orgId,org.id),inArray(a.taskId,jobs.map(j=>j.id)))) : [];
  const w = schema.workOrders;
  const [rooms, team, orders] = await Promise.all([locationOptions(org.id), teamOptions(org.id),
  canOrder ? db.select({ id: w.id, number: w.number, title: w.title, status: w.status }).from(w).where(eq(w.orgId, org.id)).orderBy(desc(w.number)) : []]);
  const places = rooms.filter(r => event?.roomIds.includes(r.id)).map(r => r.label);
  const campus = campusFor(d.campus, places, record.location, record.title);
  const linked = orders.filter(o => d.orders?.includes(o.id));
  const when = (date: Date) => formatDateTime(date, org.timezone);
  const start = event?.allDay ? formatDate(eventDay(record.startsAt, org.timezone)) + " · All day" : when(record.startsAt);
  const end = event?.allDay ? "" : eventDay(record.startsAt, org.timezone) === eventDay(record.endsAt, org.timezone) ?
    record.endsAt.toLocaleTimeString("en-US", { timeZone: org.timezone, hour: "numeric", minute: "2-digit" }) : when(record.endsAt);
  const form = (op: string, children: ReactNode, ref?: string, confirm?: string) => (
    event || op === "reconnect" ? <ActionForm action={updateEvent.bind(null, plan?.id ?? id, key, op)} className="space-y-3">
      {ref && <input type="hidden" name="ref" value={ref} />}
      {children}{confirm && <Submit variant="link-danger" confirm={confirm}>{op === "remove" ? "Remove" : "Unlink"}</Submit>}
    </ActionForm> : null
  );
  const select = (options: { id: string; label: string }[], label: string) =>
    <div className="flex items-center gap-2"><select name="ref" required aria-label={label} defaultValue="" className={inputClass + " min-w-0"}>
      <option value="" disabled>{label}</option>{options.map(x => <option value={x.id} key={x.id}>{x.label}</option>)}
    </select><Submit>Link</Submit></div>;
  const editor = (phase: string, task?: EventTask) => form(task ? "edit" : phase === "order" ? "order" : "task", <>
    <input className={inputClass} name="title" required maxLength={200} aria-label="Title" placeholder={phase === "order" ? "Repair needed" : "What needs doing?"} defaultValue={task?.title} />
    {phase === "order" ? <textarea className={inputClass} aria-label="Details" name="description" placeholder="Details" /> :
      task ? <select className={inputClass} name="phase" aria-label="Phase" defaultValue={phase}><option value="setup">Setup</option><option value="teardown">Teardown</option></select> : <input type="hidden" name="phase" value={phase} />}
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Assign to"><select name="owner" className={inputClass} defaultValue={task?.assignedToId ?? ""}><option value="">Unassigned</option>{team.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
      <Field label="Due" hint={phase !== "order" ? "Blank follows the event date." : undefined}><input name="due" type="date" className={inputClass} defaultValue={task?.due ?? ""} /></Field>
    </div><Submit>{task ? "Save changes" : phase === "order" ? "Create work order" : "Add task"}</Submit>
  </>, task?.id);
  function checklist(teardown: boolean) {
    const phase = teardown ? "teardown" : "setup";
    const list = jobs.filter(t => t.teardown === teardown);
    const done = list.filter(t => t.done).length;
    return section(teardown ? "clock" : "check", teardown ? "Teardown" : "Setup", list.length ? done + " of " + list.length + " done" : "No tasks yet", <>
      {list.map(t => {
        const remote = sources.find(r=>r.task===t.id);
        const shared = t.planId !== plan?.id;
        return <div key={t.id} className="border-b border-slate-100 pb-3">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1 wrap-anywhere"><span className={t.done ? "line-through text-slate-500" : "font-semibold"}>{t.title}</span>
              <p className="text-xs text-slate-600">{team.find(m => m.id === t.assignedToId)?.name ?? "Unassigned"} · {t.due ? formatDate(t.due) : "Event day"}</p>
            </div>
            {shared ? <Link className="st-link" href={"/events/" + t.planId}>Source task ›</Link> :
              form("done", <Submit variant="secondary" name="done" value={t.done ? "no" : "yes"}>{t.done ? "Reopen" : "Done"}</Submit>, t.id)}
          </div>
          {remote && <details className="mt-1 text-sm">
            <summary className="st-link cursor-pointer">Asana · {remote.completed?"Complete":"Open"}</summary>
            <p className="my-2 whitespace-pre-wrap wrap-anywhere">{remote.notes}</p>
            {user.role==="admin"&&!home&&<Link className="st-link" href={"/events/asana?item="+remote.id}>Review link & comments ›</Link>}
          </details>}
          {shared ? form("unshare", null, t.id, "Unlink this shared task?") : event && <details className="mt-1 text-sm">
            <summary className="st-link cursor-pointer">Edit</summary>{editor(phase, t)}
            {user.role === "admin" && form("remove", null, t.id, "Remove this task from all events?")}
          </details>}
        </div>;
      })}
      {event && <details><summary className="st-link cursor-pointer py-2">+ Add {phase} task</summary>{editor(phase)}</details>}
    </>, undefined, true, phase);
  }
  const livePlans = new Map(plans.filter(p => current.has(p.key)).map(p => [p.id, current.get(p.key)!]));
  const shareable = tasks.filter(t => livePlans.has(t.planId) && !jobs.includes(t) && !t.done);
  const choices = events.filter(e => !byKey.has(e.key)).map(e => ({ id: e.id, label: e.title + " · " + when(e.startsAt) + " · " + e.location }));
  return <>
    <div className="mb-3 flex items-center justify-between gap-3">
      <Link href="/events" className="st-link">‹ Events</Link>
      {event?.manual && <Link href={"/events/new?edit=" + event.id} className="st-link">Edit manual event</Link>}
    </div>
    <header className="st-group-header">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1>{record.title}</h1>
        <span className="rounded-xl bg-white px-3 py-2 text-sm font-semibold">{event ? readiness(jobs) : "Off calendar"}</span></div>
      <p className="mt-2 font-medium">{start}{end && " – " + end}</p>
      <p className="mt-1 text-sm wrap-anywhere">{[campus, places.join(", ") || record.location].filter((v, i, a) => v && a.indexOf(v) === i).join(" · ")}</p>
      {d.contact && <p className="mt-2 text-sm">{d.contact} {d.phone && <a className="st-link" href={"tel:" + d.phone.replace(/[^0-9+]/g, "")}>{d.phone}</a>}</p>}
    </header>
    {!event && <div className="mb-4 space-y-3 rounded-xl bg-amber-50 p-4">
      <p>This occurrence left the feed. Check for cancellation or rescheduling before using this plan. Assigned tasks are paused on Today.</p>
      {user.role === "admin" && choices.length > 0 && form("reconnect", select(choices, "Reconnect to an event without a plan"))}
    </div>}
    {!event?.manual && org.cleaning?.syncError && <p className="mb-4 text-amber-900">Calendar refresh failed. Verify the time before setup.</p>}
    <div className="st-tree">
      {event?.description && section("calendar", event.manual ? "Event details" : "Calendar notes", event.manual ? "Added in Steward" : "From the calendar feed", <p className="whitespace-pre-wrap wrap-anywhere">{event.description}</p>)}
      {checklist(false)}{checklist(true)}
      {event && user.role==="admin" && !home && <Link className="st-leaf st-branch st-link" href={"/events/asana?event="+event.id}>+ Link Asana task</Link>}
      {event && shareable.length > 0 && section("work", "Link existing task", "Completion stays with the original event",
        form("share", select(shareable.map(t => ({ id: t.id, label: t.title + " · " + livePlans.get(t.planId)!.title + " · " + when(livePlans.get(t.planId)!.startsAt) + " · " + (t.teardown ? "Teardown" : "Setup") })), "Choose an open task")))}
      {canOrder && section("upkeep", "Work orders", "Repairs tracked separately from setup", <>
        {linked.map(o => <div key={o.id} className="flex items-center justify-between gap-2">
          <Link className="st-link wrap-anywhere" href={"/work-orders/" + o.id}>#{o.number} {o.title} · {STATUS_LABEL[o.status]}</Link>
          {form("unlink", null, o.id, "Remove this link and keep the work order?")}</div>)}
        {event && <><details><summary className="st-link cursor-pointer py-2">+ New internal work order</summary>{editor("order")}</details>
          {orders.length > linked.length && form("link", select(orders.filter(o => !linked.includes(o)).map(o => ({ id: o.id, label: "#" + o.number + " " + o.title + " · " + STATUS_LABEL[o.status] })), "Choose a work order"))}</>}
      </>, linked.length)}
      {section("vendors", "Contact & campus", d.contact || "Event organizer and location", form("contact", <>
        <Field label="Staff contact"><input className={inputClass} name="contact" list="staff" defaultValue={d.contact} maxLength={120} />
          <datalist id="staff">{team.map(m => <option key={m.id} value={m.name} />)}</datalist></Field>
        <Field label="Phone"><input type="tel" className={inputClass} name="phone" maxLength={50} defaultValue={d.phone} /></Field>
        <Field label="Campus override"><input name="campus" placeholder={campus} className={inputClass} defaultValue={d.campus} maxLength={100} /></Field>
        <Submit>Save details</Submit></>))}
      {section("chat", "Facilities notes", "Internal instructions", <>
        {d.notes?.map(n => <div key={n.id}><p className="whitespace-pre-wrap wrap-anywhere">{n.text}</p><small>{n.by} · {when(new Date(n.at))}</small></div>)}
        {form("note", <><textarea className={inputClass} name="text" aria-label="New note" maxLength={5000} required /><Submit>Add note</Submit></>)}
      </>, d.notes?.length ?? 0)}
      {section("camera", "Diagrams & files", "Floor plans, photos and PDFs", <>
        {d.files?.map(f => <a className="block st-link wrap-anywhere" key={f.storedName} href={"/events/" + plan!.id + "/files/" + f.storedName} target="_blank" rel="noopener noreferrer">{f.filename} ↗</a>)}
        {form("file", <><Field label="PDF, JPEG, PNG or WebP up to 15 MB"><input required type="file" name="file" className={inputClass} accept="image/jpeg,image/png,image/webp,application/pdf" /></Field><Submit>Attach file</Submit></>)}
      </>, d.files?.length ?? 0)}
    </div>
  </>;
}
