import { eventsEnabled } from "@/lib/events-switch";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { Card, PageHeader, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { EVENT_LABEL, EVENT_STYLE, EVENT_TYPES, applyFilter, calendarEvents, type CalendarEvent } from "@/lib/calendar";
import { tradesFor } from "@/lib/constants";
import { addDays, formatDate, todayIn } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";
import { recordJob } from "@/lib/jobs";
import { sendDueReminders } from "@/lib/reminders";
import { generateDueMaintenance } from "@/lib/work-orders";

export const metadata = { title: "Calendar" };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");

function time12(t: string) {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${pad(m)}` : ""}${h < 12 ? "a" : "p"}`;
}

function Chip({ e, today, full }: { e: CalendarEvent; today: string; full?: boolean }) {
  const s = EVENT_STYLE[e.type];
  const late = !e.done && e.date < today;
  return (
    <Link
      href={e.href}
      title={`${EVENT_LABEL[e.type]}: ${e.title}${e.vendor ? ` · ${e.vendor}` : ""}${e.planned ? " · planned" : ""}`}
      className={`block rounded border-l-4 px-1.5 py-0.5 text-xs leading-snug hover:brightness-95 ${s.chip} ${
        e.planned ? "border-dashed opacity-80" : ""
      } ${full ? "px-3 py-2 text-sm" : "truncate"}`}
    >
      <span aria-hidden className="mr-1">{e.done ? "✓" : late ? "!" : s.icon}</span>
      {e.time && <span className="mr-1 font-semibold">{time12(e.time)}</span>}
      <span className={`${e.done ? "line-through opacity-70" : "font-medium"}`}>{e.title}</span>
      {full && (
        <span className="block text-xs opacity-80">
          {[EVENT_LABEL[e.type], e.trade, e.location, e.vendor, e.done ? "Done" : late ? "Overdue" : e.planned ? "Planned" : null]
            .filter(Boolean)
            .join(" · ")}
        </span>
      )}
    </Link>
  );
}

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ m?: string; type?: string; trade?: string; site?: string; vendor?: string }>;
}) {
  const { org } = await requireTab("calendar");
  const sp = await searchParams;
  const base = await baseUrl();
  await generateDueMaintenance(org, base);
  const unsent: string[] = [];
  await sendDueReminders(base, org.id, unsent);
  if (unsent.length) await recordJob("reminders", unsent);
  const today = todayIn(org.timezone);
  const ym = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.m ?? "") ? sp.m! : today.slice(0, 7);
  const [year, month] = ym.split("-").map(Number);
  const first = `${ym}-01`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = `${ym}-${pad(daysInMonth)}`;
  const lead = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const shift = (n: number) => {
    const d = new Date(Date.UTC(year, month - 1 + n, 1));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
  };

  const db = await getDb();
  const [all, locs, vendorRows] = await Promise.all([
    calendarEvents(org.id, first, last),
    locationOptions(org.id),
    db.select({ id: schema.vendors.id, name: schema.vendors.name }).from(schema.vendors).where(eq(schema.vendors.orgId, org.id)),
  ]);
  const filter = { type: sp.type, trade: sp.trade, site: sp.site, vendor: sp.vendor };
  const events = applyFilter(all, filter);
  const filtered = Object.values(filter).some(Boolean);
  const byDay = new Map<string, CalendarEvent[]>();
  for (const e of events) byDay.set(e.date, [...(byDay.get(e.date) ?? []), e]);
  const sites = locs.filter((l) => !l.parentId);
  const qs = (m: string) => {
    const p = new URLSearchParams({ m });
    for (const [k, v] of Object.entries(filter)) if (v) p.set(k, v);
    return `/calendar?${p}`;
  };
  const cells: (string | null)[] = [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => `${ym}-${pad(i + 1)}`),
  ];
  while (cells.length % 7) cells.push(null);
  const select = `${inputClass} !py-2`;

  return (
    <>
      <PageHeader
        title="Calendar"
        action={<div className="flex flex-wrap gap-2">{eventsEnabled && <Link href="/events" className={secondaryButtonClass}>Events</Link>}<Link href="/work-orders/new" className={buttonClass}>+ Work order</Link></div>}
      />
      <form key={JSON.stringify(filter)} method="get" className="no-print mb-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
        <input type="hidden" name="m" value={ym} />
        <select name="type" defaultValue={sp.type ?? ""} aria-label="Type" className={select}>
          <option value="">All types</option>
          {EVENT_TYPES.map((t) => (
            <option key={t} value={t}>{EVENT_LABEL[t]}</option>
          ))}
        </select>
        <select name="trade" defaultValue={sp.trade ?? ""} aria-label="Trade" className={select}>
          <option value="">All trades</option>
          {tradesFor(org).map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select name="site" defaultValue={sp.site ?? ""} aria-label="Building" className={select}>
          <option value="">All buildings</option>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
        <select name="vendor" defaultValue={sp.vendor ?? ""} aria-label="Vendor" className={select}>
          <option value="">All vendors</option>
          {vendorRows.map((v) => (
            <option key={v.id} value={v.id}>{v.name}</option>
          ))}
        </select>
        <div className="col-span-2 flex gap-2 sm:col-span-1">
          <button className={`${secondaryButtonClass} flex-1 !py-2`}>Filter</button>
          {filtered && (
            <Link href={`/calendar?m=${ym}`} className="self-center text-sm font-medium text-slate-500 hover:underline">
              Clear
            </Link>
          )}
        </div>
      </form>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={qs(shift(-1))} aria-label="Previous month" className={`${secondaryButtonClass} !px-3 !py-2`}>‹</Link>
          <h2 className="min-w-[10rem] text-center text-lg font-bold text-slate-900">
            {MONTHS[month - 1]} {year}
          </h2>
          <Link href={qs(shift(1))} aria-label="Next month" className={`${secondaryButtonClass} !px-3 !py-2`}>›</Link>
          {ym !== today.slice(0, 7) && (
            <Link href={qs(today.slice(0, 7))} className="ml-1 text-sm font-medium text-brand hover:underline">Today</Link>
          )}
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
          {EVENT_TYPES.map((t) => (
            <li key={t} className="flex items-center gap-1.5">
              <span aria-hidden className={`rounded border-l-4 px-1 ${EVENT_STYLE[t].chip}`}>{EVENT_STYLE[t].icon}</span>
              {EVENT_LABEL[t]}
            </li>
          ))}
          <li>! overdue · ✓ done · dashed = planned</li>
        </ul>
      </div>

      {/* month grid on a wide screen */}
      <Card className="hidden overflow-hidden lg:block">
        <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-xs font-semibold uppercase tracking-wide text-slate-500">
          {DAYS.map((d) => (
            <div key={d} className="py-2">{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {cells.map((d, i) => {
            const list = d ? (byDay.get(d) ?? []) : [];
            return (
              <div key={i} className={`min-h-28 min-w-0 border-b border-r border-slate-100 p-1.5 ${d ? "" : "bg-slate-50/60"}`}>
                {d && (
                  <>
                    <p className="mb-1 text-right text-xs">
                      <span className={d === today ? "inline-grid h-6 w-6 place-items-center rounded-full bg-brand font-bold text-white" : "text-slate-500"}>
                        {Number(d.slice(8))}
                      </span>
                    </p>
                    <div className="space-y-1">
                      {list.slice(0, 4).map((e) => (
                        <Chip key={e.key} e={e} today={today} />
                      ))}
                      {list.length > 4 && (
                        <details>
                          <summary className="cursor-pointer text-xs font-medium text-slate-500">+{list.length - 4} more</summary>
                          <div className="mt-1 space-y-1">
                            {list.slice(4).map((e) => (
                              <Chip key={e.key} e={e} today={today} />
                            ))}
                          </div>
                        </details>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      {/* day-by-day list on a phone, and the full detail under the grid */}
      <section className="lg:mt-8">
        <h2 className="mb-2 hidden font-semibold text-slate-900 lg:block">
          {events.length} item{events.length === 1 ? "" : "s"} this month
        </h2>
        {events.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-500">
            Nothing {filtered ? "matches these filters" : "is scheduled"} in {MONTHS[month - 1]}.
          </p>
        ) : (
          <div className="space-y-4">
            {[...byDay.entries()].map(([d, list]) => (
              <div key={d} className="grid gap-2 sm:grid-cols-[9rem_1fr]">
                <p className={`text-sm font-semibold ${d === today ? "text-brand" : "text-slate-700"}`}>
                  {DAYS[new Date(`${d}T00:00:00Z`).getUTCDay()]}, {formatDate(d).replace(/, \d{4}$/, "")}
                  {d === today && " · Today"}
                  {d === addDays(today, 1) && " · Tomorrow"}
                </p>
                <div className="min-w-0 space-y-1.5">
                  {list.map((e) => (
                    <Chip key={e.key} e={e} today={today} full />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
