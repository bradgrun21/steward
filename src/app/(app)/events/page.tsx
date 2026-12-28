import { eventsEnabled } from "@/lib/events-switch";
import { notFound } from "next/navigation";
import { teamOptions } from "@/lib/queries";
import { taskTime } from "@/lib/event-timing";
import { eventDay } from "@/lib/event-rules";
import { calendarLabel } from "@/lib/event-calendar";
import {eventOverview} from "@/lib/event-overview";
import { getDb, schema } from "@/db";
import { and,eq } from "drizzle-orm";
import { buttonClass } from "@/components/ui";
import Link from "next/link";
import { requireTab } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { Directory } from "./directory";

export const metadata = { title: "Events" };

export default async function Events() {
  if (!eventsEnabled) notFound();
  const session=await requireTab("calendar");
  const { org, user, home } = session;
  const m=schema.eventMessages;
  const waiting=user.role==="admin"&&!home?await (await getDb()).$count(m,and(eq(m.orgId,org.id),eq(m.state,"review"))):0;
  const [{rows,today,plans,current,tasksByPlan},team]=await Promise.all([eventOverview(session),teamOptions(org.id)]);
  const names=new Map(team.map(person=>[person.id,person.name]));
  const shared=new Set(plans.flatMap(p=>p.details.sharedTasks??[]));
  const clock=new Intl.DateTimeFormat("en-US",{timeZone:org.timezone,hour:"numeric",minute:"2-digit"});
  const directory=rows.map(row=>{
    const event=current.get(row.eventKey)!;
    const jobs=(tasksByPlan.get(row.id)??[]).map(task=>({task,at:taskTime(event,task)}))
      .sort((a,b)=>Number(a.task.teardown)-Number(b.task.teardown)||(a.at?.getTime()??Infinity)-(b.at?.getTime()??Infinity))
      .map(({task,at})=>{
        const day=at?eventDay(at,org.timezone):task.due;
        const date=day&&day!==row.day?calendarLabel(day,{month:"short",day:"numeric"}):"";
        return {id:task.id,title:task.title,done:task.done,teardown:task.teardown,shared:shared.has(task.id),
          owner:names.get(task.assignedToId??"")??"Unassigned",when:[date,at?clock.format(at):""].filter(Boolean).join(" ")};
      });
    return {...row,jobs};
  });
  const detached = plans.filter(p => !current.has(p.key)&&!(p.details.facilitiesHidden&&Object.keys(p.details).length===1&&!tasksByPlan.get(p.id)?.length));
  const sync = org.cleaning;
  return <>
    <header className="st-group-header">
      <div className="flex items-center justify-between gap-2"><h1>Events</h1>
        <Link href="/events/new" className={buttonClass}>+ Add event</Link>
      </div>
      <p className="mt-2 text-sm text-slate-600">{rows.filter(r => !r.hidden && r.end >= today).length} upcoming
      {sync?.syncedAt && " · Calendar last read " + formatDateTime(new Date(sync.syncedAt), org.timezone)}</p></header>
    {(!sync?.feed || sync.syncError) && <p className="mb-4 rounded-xl bg-amber-50 p-4 text-sm">
      {sync?.feed ? "Calendar refresh failed. Times may be out of date." : "You can add events here or connect a calendar to import them."} <Link className="st-link" href="/cleaning">Calendar settings</Link></p>}
    {detached.length > 0 && <details className="st-tree mb-4 p-4"><summary className="cursor-pointer font-semibold">Plans missing from calendar ({detached.length})</summary>
      {detached.map(p => <Link key={p.id} className="block py-2 st-link" href={"/events/" + p.id}>{p.title} · {formatDateTime(p.startsAt, org.timezone)}</Link>)}</details>}
    {user.role === "admin" && !home && <div className="flex gap-5 mb-3"><Link className="st-link" href="/events/asana">Asana inbox ›</Link><Link className="st-link" href="/events/inbox">Event inbox {waiting>0?"("+waiting+")":""} ›</Link></div>}
    <Directory manage={user.role==="admin"&&!home} rows={directory} today={today} />
  </>;
}
