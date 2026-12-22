import { equipment } from "@/lib/reservation-data";
import { getDb, schema } from "@/db";
import { and,eq } from "drizzle-orm";
import { buttonClass } from "@/components/ui";
import Link from "next/link";
import { requireTab } from "@/lib/auth";
import { formatDateTime, todayIn } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";
import { schedule } from "@/lib/event-plans";
import { eventDay, campusFor, readiness } from "@/lib/event-rules";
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
  const m=schema.eventMessages;
  const waiting=user.role==="admin"&&!home?await (await getDb()).$count(m,and(eq(m.orgId,org.id),eq(m.state,"review"))):0;
  const labels = new Map(rooms.map(r => [r.id, r.label]));
  const today = todayIn(org.timezone);
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: org.timezone, hour: "numeric", minute: "2-digit" });
  const rows = events.map(e => {
    const plan = byKey.get(e.key);
    const places = e.roomIds.map(id => labels.get(id) || "").filter(Boolean);
    const campus = campusFor(plan?.details.campus, places, e.location, e.title);
    return {
      manual: e.manual, id: plan?.id || e.id, title: e.title, campus, location: places.join(", ") || e.location,
      day: eventDay(e.startsAt, org.timezone), end: eventDay(new Date(e.endsAt.getTime() - 1), org.timezone),
      time: e.allDay ? "All day" : fmt.format(e.startsAt), status: warnings.get(plan?.id??"")||readiness(tasksByPlan.get(plan?.id ?? "") ?? [])
    };
  });
  const detached = plans.filter(p => !current.has(p.key));
  const sync = org.cleaning;
  return <>
    <header className="st-group-header">
      <div className="flex items-center justify-between gap-2"><h1>Events</h1>
        <Link href="/events/new" className={buttonClass}>+ Add event</Link>
      </div>
      <p className="mt-2 text-sm text-slate-600">{rows.filter(r => r.end >= today).length} upcoming
      {sync?.syncedAt && " · Calendar last read " + formatDateTime(new Date(sync.syncedAt), org.timezone)}</p></header>
    {(!sync?.feed || sync.syncError) && <p className="mb-4 rounded-xl bg-amber-50 p-4 text-sm">
      {sync?.feed ? "Calendar refresh failed. Times may be out of date." : "You can add events here or connect a calendar to import them."} <Link className="st-link" href="/cleaning">Calendar settings</Link></p>}
    {detached.length > 0 && <details className="st-tree mb-4 p-4"><summary className="cursor-pointer font-semibold">Plans missing from calendar ({detached.length})</summary>
      {detached.map(p => <Link key={p.id} className="block py-2 st-link" href={"/events/" + p.id}>{p.title} · {formatDateTime(p.startsAt, org.timezone)}</Link>)}</details>}
    {user.role === "admin" && !home && <div className="flex gap-5 mb-3"><Link className="st-link" href="/events/asana">Asana inbox ›</Link><Link className="st-link" href="/events/inbox">Event inbox {waiting>0?"("+waiting+")":""} ›</Link></div>}
    <Directory rows={rows} today={today} />
  </>;
}
