import {eventProgress} from "@/lib/event-timing";
import { equipment } from "@/lib/reservation-data";
import { getDb, schema } from "@/db";
import { and,eq,notInArray } from "drizzle-orm";
import { buttonClass } from "@/components/ui";
import Link from "next/link";
import { requireTab } from "@/lib/auth";
import { formatDateTime, todayIn } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";
import { schedule } from "@/lib/event-plans";
import { eventDay, campusFor, facilitiesBlocker, roomConflict } from "@/lib/event-rules";
import { Directory } from "./directory";

export const metadata = { title: "Events" };

export default async function Events() {
  const session=await requireTab("calendar");
  const { org, user, home } = session;
  const [data, rooms] = await Promise.all([schedule(org.id), locationOptions(org.id)]);
  const {events,plans,tasksByPlan,byKey,current}=data;
  const stock=await equipment(await getDb(),session,data);
  const warnings=new Map<string,string>();
  for(const row of stock?.rows??[])if(row.attention&&(!warnings.has(row.plan)||row.status.startsWith("Short")))warnings.set(row.plan,row.status.startsWith("Short")?"Shortage":row.transfer?"Transfer":"Check stock");
  const w=schema.workOrders;
  const repairs=session.hidden.includes("work-orders")?[]:await (await getDb()).select({id:w.id,room:w.locationId}).from(w)
    .where(and(eq(w.orgId,org.id),notInArray(w.status,["done","cancelled"])));
  const blockedRooms=new Set(repairs.map(r=>r.room));
  const openOrders=new Set(repairs.map(r=>r.id));
  const m=schema.eventMessages;
  const waiting=user.role==="admin"&&!home?await (await getDb()).$count(m,and(eq(m.orgId,org.id),eq(m.state,"review"))):0;
  const labels = new Map(rooms.map(r => [r.id, r.label]));
  const today = todayIn(org.timezone);
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: org.timezone, hour: "numeric", minute: "2-digit" });
  // Only compare events within the room turnover window, in start order.
  const conflicts=new Set<string>();
  for(let i=0;i<events.length;i++){
    const e=events[i];
    for(let j=i+1;j<events.length&&+events[j].startsAt<+e.endsAt+1800000;j++){
      const other=events[j];
      if(!e.location&&!e.roomIds.length)continue;
      if(roomConflict(e,other,byKey.get(e.key)?.details.campus,byKey.get(other.key)?.details.campus)){
        conflicts.add(e.key);conflicts.add(other.key);
      }
    }
  }
  const rows = events.map(e => {
    const plan = byKey.get(e.key);
    const places = e.roomIds.map(id => labels.get(id) || "").filter(Boolean);
    const campus = campusFor(plan?.details.campus, places, e.location, e.title);
    const issues=[warnings.get(plan?.id??""),e.roomIds.some(id=>blockedRooms.has(id))||plan?.details.orders?.some(id=>openOrders.has(id))?"Open repair":"",
      conflicts.has(e.key)?"Room conflict":"",!e.roomIds.length&&!e.location?"Check room":""].filter((s):s is string=>!!s);
    return {
      ...eventProgress(e,tasksByPlan.get(plan?.id??"")??[],issues),
      eventKey:e.key,
      hidden:!!plan?.details.facilitiesHidden&&!facilitiesBlocker(plan.details,tasksByPlan.get(plan.id)??[],openOrders),
      manual: e.manual, id: plan?.id || e.id, title: e.title, campus, location: places.join(", ") || e.location,
      day: eventDay(e.startsAt, org.timezone), end: eventDay(new Date(e.endsAt.getTime() - 1), org.timezone),
      time: e.allDay ? "All day" : fmt.format(e.startsAt)
    };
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
    <Directory manage={user.role==="admin"&&!home} rows={rows} today={today} />
  </>;
}
