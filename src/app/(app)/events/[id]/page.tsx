import { eventsEnabled } from "@/lib/events-switch";
import {EventVisibility} from "@/components/event-visibility";
import {facilitiesBlocker} from "@/lib/event-rules";
import { EventType } from "@/components/event-type";
import {eventProgress,taskTime} from "@/lib/event-timing";
import {Timeline} from "./timeline";
import { materials } from "@/lib/room-layout";
import { Drawing } from "./room/drawing";
import { equipment } from "@/lib/reservation-data";
import { poolKey } from "@/lib/reservations";
import { Reserve } from "./reserve";
import { option, seriesId } from "@/lib/event-series";
import { Scope } from "../scope";
import { AlertEditor } from "./alerts";
import { alertVersion, message } from "@/lib/event-alerts";
import { smsConfigured, toE164 } from "@/lib/sms";
import { aiConfigured } from "@/lib/nameplate";
import { briefInput, warnings } from "@/lib/event-brief";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { ReactNode } from "react";
import { getDb, schema } from "@/db";
import type { EventTask } from "@/db/schema";
import { requireTab } from "@/lib/auth";
import { schedule } from "@/lib/event-plans";
import { campusFor, eventDay } from "@/lib/event-rules";
import { isStaff, teamOptions, locationOptions } from "@/lib/queries";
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

export default async function EventPage({ params,searchParams }: { searchParams:Promise<{equipment?:string;room?:string;need?:string}>; params: Promise<{ id: string }> }) {
  if (!eventsEnabled) notFound();
  const session=await requireTab("calendar");
  const { org, user, hidden, home } = session;
  const { id } = await params;
  const data=await schedule(org.id);
  const { plans, events, tasks, tasksByPlan, current, byKey } = data;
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
  const rawSources = jobs.length ? await db.select({ id:a.id, task:a.taskId, notes:sql<string>`coalesce(${a.approval}->>'notes',${a.data}->>'notes')`, completed:sql<boolean>`(${a.data}->>'completed')::boolean` })
    .from(a).where(and(eq(a.orgId,org.id),inArray(a.taskId,jobs.flatMap(j=>j.copiedFrom?[j.id,j.copiedFrom]:[j.id])))) : [];
  const sources=jobs.flatMap(j=>{
    const a=rawSources.find(r=>r.task===j.id) ?? rawSources.find(r=>r.task===j.copiedFrom);
    return a?[{...a,task:j.id,planned:a.task!==j.id}]:[];
  });
  const w = schema.workOrders;
  const [rooms, team, orders] = await Promise.all([locationOptions(org.id), teamOptions(org.id),
  canOrder ? db.select({ id: w.id, number: w.number, locationId:w.locationId, title: w.title, status: w.status }).from(w).where(eq(w.orgId, org.id)).orderBy(desc(w.number)) : []]);
  const places = rooms.filter(r => event?.roomIds.includes(r.id)).map(r => r.label);
  const campus = campusFor(d.campus, places, record.location, record.title);
  const linked = orders.filter(o => d.orders?.includes(o.id));
  const when = (date: Date) => formatDateTime(date, org.timezone);
  const start = event?.allDay ? formatDate(eventDay(record.startsAt, org.timezone)) + " · All day" : when(record.startsAt);
  const end = event?.allDay ? "" : eventDay(record.startsAt, org.timezone) === eventDay(record.endsAt, org.timezone) ?
    record.endsAt.toLocaleTimeString("en-US", { timeZone: org.timezone, hour: "numeric", minute: "2-digit" }) : when(record.endsAt);
  const admin=user.role==="admin"&&!home;
  const b=d.brief;
  const hash=event?briefInput(event,org.timezone,d,jobs,sources,plan?.id).hash:"";
  const stale=b&&hash!==b.hash;
  const flags=event?warnings(event,events,org.timezone,d,jobs,byKey):[];
  const repairs=orders.filter(o=>o.status!=="done"&&o.status!=="cancelled"&&(linked.includes(o)||event?.roomIds.includes(o.locationId??"")));
  const excluded=!!d.facilitiesHidden&&!facilitiesBlocker(d,jobs,new Set(repairs.map(r=>r.id)));
  const u=schema.users,m=schema.eventMessages;
  const recipients=admin&&event&&smsConfigured()?(await db.select({id:u.id,name:u.name,phone:u.phone,active:u.active,smsConsentAt:u.smsConsentAt}).from(u).where(and(eq(u.orgId,org.id),eq(u.active,true),isStaff)))
    .filter(r=>r.smsConsentAt&&toE164(r.phone)).map(r=>({id:r.id,label:r.name+" · "+r.phone,version:alertVersion(event,r,org)})):[];
  const history=admin&&plan?await db.select({kind:m.kind,state:m.state}).from(m).where(and(eq(m.orgId,org.id),eq(m.planId,plan.id))):[];
  const sent=history.filter(h=>h.kind==="ready"||h.kind==="missing");
  const paused=d.alerts&&!recipients.some(r=>r.version===d.alerts?.version);
  const paramsRoom=await searchParams;
  const needs=materials(d.layout?.pieces??[]);
  const need=needs.find(n=>n.kind===paramsRoom.need);
  const stock=event?await equipment(db,session,data):null;
  const booked=stock?.rows.filter(h=>h.plan===plan?.id)??[];
  const issues=booked.filter(h=>h.attention);
  const shortage=issues.find(h=>h.status.startsWith("Short"));
  const stockAlert=shortage?shortage.status+" "+shortage.pool?.name:issues.some(h=>h.transfer)?"Transfer needed":issues.length?"Check equipment":"";
  if(stockAlert)flags.push(stockAlert+" · see Equipment");
  const checks=flags.length+repairs.length;
  const blockers=[stockAlert,repairs.length?"Open repair":"",flags.some(f=>/overlap|turnaround/i.test(f))?"Room conflict":"",!event?.roomIds.length&&!event?.location?"Check room":""].filter(Boolean);
  const progress=event?eventProgress(event,jobs,blockers):null;
  function scheduled(t:EventTask){
    const e=t.planId===plan?.id?event:livePlans.get(t.planId);
    return e?taskTime(e,t):null;
  }
  const options=events.map(e=>option(e,org.timezone));
  const series=event?seriesId(event):"";
  const dates=series?options.filter(o=>o.series===series):[];
  const rules=schema.eventRules;
  const allRules=admin&&series?await db.select().from(rules).where(and(eq(rules.orgId,org.id),eq(rules.series,series))):[];
  const activeRules=allRules.filter(rule=>rule.payload.kind!=="equipment"||stock);
  function ruleLabel(x:import("@/db/schema").SeriesPayload){
    switch(x.kind){
      case "timeline":return "Schedule · "+x.steps.length+" tasks";
      case "layout":return "Layout · "+x.layout.name;
      case "equipment":return "Equipment · "+x.booking.quantity+" "+(stock?.catalog.find(pool=>pool.key===poolKey(x.booking))?.name??"items");
      case "task":return x.title+(x.asana?" · Auto-link Asana":"");
      case "note":return x.note.text.slice(0,90);
      case "file":return x.file.filename;
      case "order":return "Linked work order";
      case "contact":return x.name;
    }
  }
  const scope=(task=false,hint?:string,existing=false)=>event&&options.length>1?<Scope options={options} id={event.id} task={task} hint={hint} existing={existing}/>:null;
  const form = (op: string, children: ReactNode, ref?: string, confirm?: string) => (
    event || op === "reconnect" ? <ActionForm action={updateEvent.bind(null, plan?.id ?? id, key, op)} className="space-y-3">
      {ref && <input type="hidden" name="ref" value={ref} />}
      {children}{confirm && <Submit variant="link-danger" confirm={confirm}>{op === "remove" ? "Remove" : "Unlink"}</Submit>}
    </ActionForm> : null
  );
  const again=(op:string,ref:string)=>event&&options.length>1&&<details className="my-2 text-sm"><summary className="st-link cursor-pointer">Apply to more events</summary>
    {form(op,<>{scope(op==="spread",undefined,true)}<Submit variant="secondary">Apply to events</Submit></>,ref)}
  </details>;
  const select = (options: { id: string; label: string }[], label: string) =>
    <div className="flex items-center gap-2"><select name="ref" required aria-label={label} defaultValue="" className={inputClass + " min-w-0"}>
      <option value="" disabled>{label}</option>{options.map(x => <option value={x.id} key={x.id}>{x.label}</option>)}
    </select><Submit>Link</Submit></div>;
  const editor = (phase: string, task?: EventTask) => form(task ? "edit" : phase === "order" ? "order" : "task", <>
    <input className={inputClass} name="title" required maxLength={200} aria-label="Title" placeholder={phase === "order" ? "Repair needed" : "What needs doing?"} defaultValue={task?.title} />
    {phase === "order" ? <textarea className={inputClass} aria-label="Details" name="description" placeholder="Details" /> :
      <EventType initial={task?.category} after={phase==="teardown"} fixed={!task}/>}
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Assign to"><select name="owner" className={inputClass} defaultValue={task?.assignedToId ?? ""}><option value="">Unassigned</option>{team.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
      {task&&task.relativeMinutes!==null&&event&&!event.allDay?
      <Field label="Minutes before start / after end" hint="Setup uses start. Teardown uses end."><input name="minutes" type="number" className={inputClass} required min={0} max={1440} defaultValue={task.relativeMinutes}/></Field>:
      <Field label="Due" hint={phase !== "order" ? "Blank follows the event date." : undefined}><input name="due" type="date" className={inputClass} defaultValue={task?.due ?? ""} /></Field>}
    </div>{!task&&scope(phase!=="order",phase==="order"?"One work order is linked to each selected event.":undefined)}<Submit>{task ? "Save changes" : phase === "order" ? "Create work order" : "Add task"}</Submit>
  </>, task?.id);
  function checklist(teardown: boolean) {
    const phase = teardown ? "teardown" : "setup";
    const list = jobs.filter(t => t.teardown === teardown).sort((a,b)=>(scheduled(a)?.getTime()??Infinity)-(scheduled(b)?.getTime()??Infinity));
    const done = list.filter(t => t.done).length;
    return section(teardown ? "clock" : "check", teardown ? "Teardown" : "Setup", list.length ? done + " of " + list.length + " done" : "No tasks yet", <>
      {list.map(t => {
        const remote = sources.find(r=>r.task===t.id);
        const shared = t.planId !== plan?.id;
        const group=plans.filter(other=>other.details.sharedTasks?.includes(t.id)&&other.id!==t.planId).length;
        return <div key={t.id} className="border-b border-slate-100 pb-3">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1 wrap-anywhere"><span className={t.done ? "line-through text-slate-500" : "font-semibold"}>{t.title}</span>{t.category&&<small className="block text-teal-800">{t.category}</small>}
              <p className="text-xs text-slate-600">{team.find(m => m.id === t.assignedToId)?.name ?? "Unassigned"} · {scheduled(t)?when(scheduled(t)!):t.due ? formatDate(t.due) : "Event day"}</p>
            </div>
            {form("done", <Submit confirm={group?"Change completion on all "+(group+1)+" linked events?":undefined} variant="secondary" name="done" value={t.done ? "no" : "yes"}>{t.done ? "Reopen" : "Done"}</Submit>, t.id)}
          </div>
          {group>0&&<p className="text-xs text-teal-800">Shared · {group+1} events {shared&&<Link className="st-link" href={"/events/"+t.planId}>View original ›</Link>}</p>}
          {remote && <details className="mt-1 text-sm">
            <summary className="st-link cursor-pointer">Asana · {remote.planned?"Planned":remote.completed?"Complete":"Open"}</summary>
            <p className="my-2 whitespace-pre-wrap wrap-anywhere">{remote.notes}</p>
            {!remote.planned&&user.role==="admin"&&!home&&<Link className="st-link" href={"/events/asana?item="+remote.id}>Review link & comments ›</Link>}
          </details>}
          {shared ? form("unshare", null, t.id, "Unlink this shared task?") : event && <details className="mt-1 text-sm">
            <summary className="st-link cursor-pointer">Edit</summary>{editor(phase, t)}{again("spread",t.id)}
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
        <span className="rounded-xl bg-white px-3 py-2 text-sm font-semibold">{progress?progress.status:"Off calendar"}</span></div>
      {progress&&progress.total>0&&<p className="mt-2 text-sm">Setup · {progress.done}/{progress.total} complete ({progress.percent}%)</p>}
      <p className="mt-2 font-medium">{start}{end && " – " + end}</p>
      <p className="mt-1 text-sm wrap-anywhere">{[campus, places.join(", ") || record.location].filter((v, i, a) => v && a.indexOf(v) === i).join(" · ")}</p>
      {dates.length>1&&<details className="mt-2 text-sm"><summary className="cursor-pointer font-semibold">Series · {dates.findIndex(o=>o.id===event?.id)+1} of {dates.length} dates</summary>
        <div className="mt-2 max-h-60 overflow-auto rounded-xl bg-white p-3">{dates.map(o=><Link key={o.id} className="block st-link py-2 wrap-anywhere" href={"/events/"+o.id}>{o.id===event?.id?"✓ ":""}{o.label}</Link>)}</div>
      </details>}
      {event&&admin&&<div className="mt-3 flex items-center gap-2 text-sm"><EventVisibility id={plan?.id??event.id} eventKey={key} hidden={excluded} title={event.title+" · "+start}/>{excluded?"Hidden from facilities":"No facilities work needed?"}</div>}
      {d.contact && <p className="mt-2 text-sm">{d.contact} {d.phone && <a className="st-link" href={"tel:" + d.phone.replace(/[^0-9+]/g, "")}>{d.phone}</a>}</p>}
    </header>
    {!event && <div className="mb-4 space-y-3 rounded-xl bg-amber-50 p-4">
      <p>This occurrence left the feed. Check for cancellation or rescheduling before using this plan. Assigned tasks are paused on Today.</p>
      {user.role === "admin" && choices.length > 0 && form("reconnect", select(choices, "Reconnect to an event without a plan"))}
    </div>}
    {!event?.manual && org.cleaning?.syncError && <p className="mb-4 text-amber-900">Calendar refresh failed. Verify the time before setup.</p>}
    <div className="st-tree">
      {event&&!event.allDay&&section("clock","Setup & teardown schedule","Build timed tasks for this event or series",
        form("timeline",<Timeline start={+event.startsAt} end={+event.endsAt} zone={org.timezone} id={event.id} options={options} team={team}
          existing={jobs.flatMap(t=>t.scheduleKey?[t.scheduleKey]:[])}/>),undefined,false,"schedule")}
      {(event||d.layout)&&section("calendar","Room layout",d.layout?.name??"Draw a setup or reuse a saved layout",<>
        {d.layout&&<>
          <Drawing pieces={d.layout.pieces} src={d.layout.floor?"/events/"+plan!.id+"/files/"+d.layout.floor.storedName:undefined} pdf={d.layout.floor?.storedName.endsWith(".pdf")}/>
          {needs.map(n=><div className="flex items-center justify-between gap-2 border-b border-slate-100 py-1 text-sm" key={n.kind}>
            <span><b>{n.quantity}</b> {n.quantity===1?n.name.replace(/s$/,""):n.name}</span>
            {stock&&<Link className="st-link" href={"/events/"+plan!.id+"?equipment=1&need="+n.kind+"#equipment"}>Use count ›</Link>}
          </div>)}
          {stock&&<p className="text-xs text-slate-600">Choose a count to review stock and reserve. Layout changes leave reservations unchanged.</p>}
        </>}
        {event&&<Link className="st-link inline-block py-2" href={"/events/"+(plan?.id??id)+"/room"}>{d.layout?"Edit or print layout ›":"+ Create room layout"}</Link>}
        {event&&admin&&d.layout&&form("removeLayout",<Submit variant="link-danger" confirm="Remove this date’s layout? Files and reservations will stay.">Remove this layout</Submit>,d.layout.version)}
      </>,undefined,paramsRoom.room==="1","room")}
      {event&&stock&&section("work","Equipment",stockAlert||(booked.length?"Reserved from Inventory":"Reserve tables, chairs and more"),<>
        {booked.map(h=><div key={h.key} className="space-y-1 border-b pb-3 text-sm wrap-anywhere">
          <div className="flex flex-wrap justify-between gap-2"><b>{h.booking.quantity} {h.booking.unit} {h.pool?.name??"Unavailable inventory item"}</b>
            <span className={h.attention?"font-semibold text-amber-900":"text-emerald-800"}>{h.status}</span></div>
          <p>{when(new Date(h.start))} – {when(new Date(h.end))}</p>
          {h.pool&&<p>Pickup · {h.pool.origin} · {h.pool.spots.join(" / ")}</p>}
          {h.transfer&&<p className="font-semibold text-amber-900">Transfer · {h.pool?.campus} → {h.destination}</p>}
          {!h.destination&&<p>Set the campus under Contact & campus to check transfers.</p>}
          {!!h.conflicts.length&&<details><summary className="cursor-pointer">Overlaps · {h.peak} reserved elsewhere at peak</summary>
            {h.conflicts.map(other=><Link key={other.plan} href={"/events/"+other.plan} className="st-link block">{other.title} · {other.booking.quantity} · {when(new Date(other.start))}</Link>)}</details>}
          {form("release",<><input type="hidden" name="pool" value={h.key}/><input type="hidden" name="previous" value={JSON.stringify(h.booking)}/>
            <Submit variant="link-danger" confirm="Release this equipment for this date only?">Release this date</Submit></>)}
        </div>)}
        {stock.catalog.length? <details key={need?.kind} open={!booked.length||!!need}><summary className="cursor-pointer st-link mb-3">Reserve or update equipment</summary>
          {form("reserve",<Reserve need={need} key={JSON.stringify(d.equipment)+need?.kind} catalog={stock.catalog} holds={stock.holds} plan={plan?.id??""} start={+event.startsAt} end={+event.endsAt} id={event.id} options={options} destination={stock.destinations.get(event.id)??""}/>)}
        </details>:<p>Add an approved item in Inventory to reserve equipment.</p>}
        <Link className="st-link block" href="/inventory">View inventory and reservations ›</Link>
      </>,booked.length,(await searchParams).equipment==="1","equipment")}
      {event&&!!activeRules.length&&section("calendar","Series assignments","Following new calendar dates",activeRules.map(rule=><div key={rule.id} className="border-b pb-2 text-sm wrap-anywhere">
        <b>{ruleLabel(rule.payload)}</b>
        <p>{rule.since?"From "+when(rule.since):"Entire series"}</p>
        {form("stopRule",<Submit variant="link-danger" confirm="Stop adding this to newly synced dates? Existing dates stay unchanged.">Stop following</Submit>,rule.id)}
      </div>),activeRules.length)}
      {event && section("work","Facilities brief",stale?"Sources changed · refresh brief":checks?checks+" to review":b?"Updated "+when(new Date(b.at)):"Setup needs, supplies & timing",<>
        {checks>0&&<div className="rounded-xl bg-amber-50 p-3 text-sm space-y-1">
          {flags.map((f,i)=><p key={i}>{f}</p>)}
          {repairs.map(r=><Link key={r.id} className="block st-link" href={"/work-orders/"+r.id}>Open repair · #{r.number} {r.title}</Link>)}
        </div>}
        {b&&<div className="space-y-3 wrap-anywhere">
          <p className="text-xs font-semibold">{stale?"Out of date · check sources before setup":"AI draft · verify quantities against the originals"}</p>
          <p>{b.summary}</p>
          {!!b.diagrams?.length&&<p className="text-xs">Diagrams included · {b.diagrams.join(", ")}</p>}
          {b.supplies.map((s,i)=><div key={i} className="flex items-baseline justify-between gap-3 border-b border-slate-100 pb-2">
            <div>{s.item}<small className="block text-slate-500">{s.source}</small></div><b>{s.quantity}</b></div>)}
          {b.questions.length>0&&<div className="rounded-xl bg-amber-50 p-3"><b>Confirm with staff</b>{b.questions.map((q,i)=><p key={i}>{q}</p>)}</div>}
          {!stale&&b.actions.filter(a=>!jobs.some(j=>j.title===a.title)).map((a,i)=><div key={i}>{form("task",<>
            <input type="hidden" name="phase" value={a.teardown?"teardown":"setup"}/>
            <Field label={a.teardown?"Suggested teardown":"Suggested setup"}><input name="title" className={inputClass} required defaultValue={a.title} maxLength={200}/></Field>
            {scope(true)}<Submit variant="secondary">Add task</Submit></>)}</div>)}
        </div>}
        {admin&&aiConfigured()&&form("brief",<>
          <input type="hidden" name="hash" value={hash}/>
          <p className="text-xs text-slate-600">Uses calendar details, tasks, linked Asana descriptions, team notes and diagrams. Private comments stay in Asana until shared.</p>
          {!!d.files?.length&&<fieldset className="space-y-2 text-sm"><legend>Include diagrams · up to 5 files, 15 MB total</legend>
            {d.files.map(f=><label className="block wrap-anywhere" key={f.storedName}><input type="checkbox" name="diagram" value={f.storedName}/> {f.filename}</label>)}
          </fieldset>}
          <Submit confirm="Send these sources and selected files to Anthropic and share the resulting draft on this event?">{b?"Refresh brief":"Generate AI brief"}</Submit>
        </>)}
        {admin&&b&&form("clearBrief",<Submit variant="link-danger" confirm="Remove this AI brief?">Remove brief</Submit>)}
      </>,undefined,false,"brief")}
      {event&&admin&&section("chat","Staff texts",history.some(h=>h.state==="review")?"Reply waiting for review":paused?"Paused · review contact or event":sent.length===2?"View text history":d.alerts?"Automatic texts approved":"Off · per event",<>
        {history.some(h=>h.state==="review")&&<Link href="/events/inbox" className="st-link">Review staff reply ›</Link>}
        {sent.map(h=><p key={h.kind}>{h.kind==="ready"?"Setup complete":"Missing details"} · {h.state}</p>)}
        {paused&&<p>Event or contact changed. Review before enabling texts again.</p>}
        {!recipients.length&&<p>Connect texting and add a staff member who has agreed to receive texts.</p>}
        {!!recipients.length&&sent.length<2&&form("alerts",<AlertEditor key={JSON.stringify(d.alerts)} options={recipients} initial={recipients.find(r=>r.id===d.alerts?.staff)?.id??""}
          missing={sent.some(h=>h.kind==="missing")?"":d.alerts?.question??""} complete={!sent.some(h=>h.kind==="ready")&&!!d.alerts?.ready}
          sent={sent.map(h=>h.kind)} template={message(org,event,d.alerts?.code??"[code]","{{question}}")}/>)}
        {d.alerts&&sent.length<2&&form("alerts",<Submit variant="link-danger">Disable automatic texts</Submit>)}
      </>)}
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
          {orders.length > linked.length && form("link", <>{scope(false,"The same repair will be linked to all selected dates.")}{select(orders.filter(o => !linked.includes(o)).map(o => ({ id: o.id, label: "#" + o.number + " " + o.title + " · " + STATUS_LABEL[o.status] })), "Choose a work order")}</>)}</>}
      </>, linked.length)}
      {section("vendors", "Contact & campus", d.contact || "Event organizer and location", form("contact", <>
        <Field label="Staff contact"><input className={inputClass} name="contact" list="staff" defaultValue={d.contact} maxLength={120} />
          <datalist id="staff">{team.map(m => <option key={m.id} value={m.name} />)}</datalist></Field>
        <Field label="Phone"><input type="tel" className={inputClass} name="phone" maxLength={50} defaultValue={d.phone} /></Field>
        <Field label="Campus override"><input name="campus" placeholder={campus} className={inputClass} defaultValue={d.campus} maxLength={100} /></Field>
        {scope(false,"Only fills blank contacts. Campus and text approvals stay on this date.")}<Submit>Save details</Submit></>))}
      {section("chat", "Facilities notes", "Internal instructions", <>
        {d.notes?.map(n => <div key={n.id}><p className="whitespace-pre-wrap wrap-anywhere">{n.text}</p><small>{n.by} · {when(new Date(n.at))}</small>{again("spreadNote",n.id)}</div>)}
        {form("note", <><textarea className={inputClass} name="text" aria-label="New note" maxLength={5000} required />{scope()}<Submit>Add note</Submit></>)}
      </>, d.notes?.length ?? 0)}
      {section("camera", "Diagrams & files", "Floor plans, photos and PDFs", <>
        {d.files?.map(f => <div key={f.storedName}><a className="block st-link wrap-anywhere" href={"/events/" + plan!.id + "/files/" + f.storedName} target="_blank" rel="noopener noreferrer">{f.filename} ↗</a>{again("spreadFile",f.storedName)}</div>)}
        {form("file", <><Field label="PDF, JPEG, PNG or WebP up to 15 MB"><input required type="file" name="file" className={inputClass} accept="image/jpeg,image/png,image/webp,application/pdf" /></Field>{scope()}<Submit>Attach file</Submit></>)}
      </>, d.files?.length ?? 0)}
    </div>
  </>;
}
