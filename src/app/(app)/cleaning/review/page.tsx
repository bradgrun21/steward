import { eventsEnabled } from "@/lib/events-switch";
import { notFound } from "next/navigation";
import Link from "next/link";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { addCleanRoom, approveCleaning, setCleanRoom } from "@/app/actions/cleaning";
import { ActionForm, Submit } from "@/components/action-form";
import { CleaningWeeks } from "@/components/cleaning-weeks";
import { MapPick } from "@/components/map-pick";
import { RoomSearch } from "@/components/room-search";
import { Card, Empty, PageHeader, Tag } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { DAYS_AHEAD, WEEKDAYS, byEvent, dayLabel, dayPlan, mondayOf, nextMonday, reviewOn, timing } from "@/lib/cleaning";
import { hourLabel } from "@/lib/brief-rules";
import { addDays, formatDateTime, isValidDate, todayIn } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Review cleaning" };

// Where an admin looks over the rooms Steward suggests for each day, adds or
// removes rooms, and approves them before anything goes to the vendor.
export default async function CleaningReviewPage({ searchParams }: { searchParams: Promise<{ week?: string; from?: string; weeks?: string; pick?: string }> }) {
  if (!eventsEnabled) notFound();
  const { org } = await requireAdmin();
  const sp = await searchParams;
  const s = org.cleaning ?? {};
  const today = todayIn(org.timezone);
  const next = nextMonday(today);
  const last = mondayOf(addDays(today, DAYS_AHEAD - 6));
  // any week from this one to twelve weeks out
  const asked = sp.from && isValidDate(sp.from) ? mondayOf(sp.from) : null;
  const thisWeek = sp.week === "this" || (asked !== null && asked < next);
  const monday = thisWeek ? mondayOf(today) : asked && asked <= last ? asked : next;
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter((d) => d >= today);
  const tm = timing(s);
  const weekHref = (m: string) => (m < next ? "/cleaning/review?week=this" : m === next ? "/cleaning/review" : `/cleaning/review?from=${m}`);
  const db = await getDb();
  const [places, plans, [vendor]] = await Promise.all([
    locationOptions(org.id),
    Promise.all(days.map((d) => dayPlan(org, d))),
    s.vendorId ? db.select({ name: schema.vendors.name }).from(schema.vendors).where(eq(schema.vendors.id, s.vendorId)) : Promise.resolve([]),
  ]);
  // the floor plans with outlined rooms, for picking rooms by clicking the map
  const pick = sp.pick && days.includes(sp.pick) ? sp.pick : null;
  const [drawn, pictures] = pick
    ? await Promise.all([
        db.select({ id: schema.locations.id, name: schema.locations.name, mapId: schema.locations.areaMapId, area: schema.locations.area }).from(schema.locations).where(and(eq(schema.locations.orgId, org.id), isNotNull(schema.locations.areaMapId), isNotNull(schema.locations.area))),
        db.select().from(schema.siteMaps).where(eq(schema.siteMaps.orgId, org.id)).orderBy(asc(schema.siteMaps.name)),
      ])
    : [[], []];
  const pickHref = (day: string | null) => `${weekHref(monday)}${day ? `${weekHref(monday).includes("?") ? "&" : "?"}pick=${day}` : ""}#d-${day ?? pick}`;
  const waiting = plans.filter((p) => !p.approvedAt).length;
  const total = plans.reduce((n, p) => n + p.rooms.length, 0);
  const willEmail = !!s.weekly && !!vendor && s.weekRemindedFor === monday && s.weekSentFor !== monday;
  const tab = (on: boolean) => `rounded-lg border px-3 py-1.5 text-sm font-medium ${on ? "border-brand bg-brand-soft text-brand-dark" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`;

  return (
    <>
      <PageHeader
        title="Review cleaning"
        subtitle="Look over the rooms for each day, add or remove rooms, then approve. Nothing goes to the vendor on its own until a day is approved."
        action={<Link href="/cleaning" className="text-sm font-medium text-brand hover:underline">Back to Cleaning</Link>}
      />
      {!s.feed ? (
        <Empty title="Connect your calendar first">Add the calendar link under Cleaning, then come back here.</Empty>
      ) : (
        <div data-review>
          <CleaningWeeks org={org} activeWeek={monday} all={sp.weeks === "all"} moreHref={`${weekHref(monday)}${weekHref(monday).includes("?") ? "&" : "?"}weeks=all`} />
          <nav aria-label="Week" className="mb-4 flex flex-wrap items-center gap-2" data-week-nav>
            {thisWeek ? <span className={`${tab(false)} opacity-40`}>‹ Earlier</span> : <Link href={weekHref(addDays(monday, -7))} className={tab(false)} data-prev-week>‹ Earlier</Link>}
            <span className={tab(true)} data-week-label>
              {thisWeek ? "This week" : monday === next ? "Next week" : `In ${Math.round((new Date(monday).getTime() - new Date(next).getTime()) / 604800000) + 1} weeks`} · {dayLabel(days[0])} to {dayLabel(addDays(monday, 6))}
            </span>
            {monday >= last ? <span className={`${tab(false)} opacity-40`}>Later ›</span> : <Link href={weekHref(addDays(monday, 7))} className={tab(false)} data-next-week>Later ›</Link>}
            {monday !== next && <Link href="/cleaning/review" className="text-sm font-medium text-brand hover:underline">Back to next week</Link>}
          </nav>
          {!reviewOn(s) && <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">Approval is switched off in Cleaning settings, so lists go without waiting. Rooms you add or remove here still apply.</p>}

          <Card className="mb-5 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3" data-review-summary>
              <p className="text-sm text-slate-700">
                <span className="font-semibold text-slate-900">{total} room cleaning{total === 1 ? "" : "s"}</span> over {days.length} day{days.length === 1 ? "" : "s"}.{" "}
                {waiting ? `${waiting} day${waiting === 1 ? "" : "s"} waiting for approval.` : "Every day is approved."}
              </p>
              {(waiting > 0 || willEmail) && (
                <ActionForm action={approveCleaning.bind(null, days[0], 7)}>
                  <Submit confirm={willEmail ? `Approve these days and email the week ahead to ${vendor!.name}?` : "Approve all of these days?"}>
                    {willEmail ? `Approve the week and email ${vendor!.name} now` : thisWeek ? "Approve the rest of this week" : "Approve the week"}
                  </Submit>
                </ActionForm>
              )}
            </div>
            {!thisWeek && s.weekly && vendor && s.weekSentFor !== monday && !willEmail && (
              <p className="mt-2 text-sm text-slate-500" data-week-when>The week-ahead email for this week goes to {vendor.name} on the {WEEKDAYS[tm.weekDay]} before, at {hourLabel(tm.weekHour)}, once every day is approved.</p>
            )}
            {!thisWeek && s.weekSentFor === monday && <p className="mt-2 text-sm text-slate-500">The week-ahead email for this week has been sent. Changes you make now still show on each day&apos;s link.</p>}
          </Card>

          <div className="space-y-4">
            {plans.map((p) => {
              const free = places.filter((pl) => !p.rooms.some((r) => r.id === pl.id));
              return (
                <Card key={p.day} className="p-5">
                  <div data-review-day={p.day} id={`d-${p.day}`} className="scroll-mt-60">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h2 className="font-bold text-slate-900">{p.day === today ? `Today · ${dayLabel(p.day)}` : dayLabel(p.day, true)}</h2>
                        <p className="text-sm text-slate-600">
                          {p.rooms.length ? `${p.rooms.length} room${p.rooms.length === 1 ? "" : "s"}` : "Nothing to clean"}
                          {p.toCheck.length > 0 && (
                            <>
                              {" · "}
                              <Link href={`/cleaning?day=${p.day}`} className="font-medium text-amber-800 hover:underline">{p.toCheck.length} event{p.toCheck.length === 1 ? "" : "s"} with no room found</Link>
                            </>
                          )}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                      <Link href={pickHref(pick === p.day ? null : p.day)} scroll={false} data-pick-link className="text-sm font-medium text-brand hover:underline">{pick === p.day ? "Close map" : "Pick on map"}</Link>
                      {p.rooms.length > 0 && <Link href={`/cleaning?day=${p.day}#map`} data-view-map className="text-sm font-medium text-brand hover:underline">View map</Link>}
                      {p.approvedAt ? (
                        <span data-approved><Tag>Approved {formatDateTime(p.approvedAt, org.timezone)}</Tag></span>
                      ) : (
                        <ActionForm action={approveCleaning.bind(null, p.day, 1)}>
                          <Submit variant="secondary" className="!px-3 !py-1.5">Approve this day</Submit>
                        </ActionForm>
                      )}
                      </div>
                    </div>

                    {byEvent(p.rooms).map((g) => (
                      <section key={g.key} data-event-group className="mt-3 border-t border-slate-100 pt-3">
                        <h3 className="font-semibold text-slate-900">
                          {g.events.length === 0 && "Added by staff"}
                          {g.events.map((e, i) => (
                            <span key={i} data-event-line className="block">
                              {e.title} <span className="font-normal text-slate-500">· {e.when}</span>
                            </span>
                          ))}
                        </h3>
                        <ul className="mt-1.5 divide-y divide-slate-100 rounded-lg bg-slate-50 px-3">
                          {g.rooms.map((r) => (
                            <li key={r.id} data-review-room={r.name} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                              <span className="min-w-0 text-slate-800">
                                {r.label}
                                {!r.added && <span className="text-slate-500"> · {r.freeFrom}</span>}
                                <span className="block text-xs text-slate-500" data-room-tasks>
                                  {r.tasks.length ? r.tasks.join(" · ") : (
                                    <Link href={`/locations/${r.id}`} className="font-medium text-brand hover:underline">Choose what to clean</Link>
                                  )}
                                  {r.tasks.length > 0 && (
                                    <Link href={`/locations/${r.id}`} className="ml-2 font-medium text-brand hover:underline">Change</Link>
                                  )}
                                </span>
                              </span>
                              <ActionForm action={setCleanRoom.bind(null, p.day, r.id, false)}>
                                <Submit variant="link-danger">Remove</Submit>
                              </ActionForm>
                            </li>
                          ))}
                        </ul>
                      </section>
                    ))}
                    {p.removed.length > 0 && (
                      <ul className="mt-2 space-y-1" data-review-removed>
                        {p.removed.map((r) => (
                          <li key={r.id} className="flex items-center justify-between gap-3 text-sm text-slate-500">
                            <span><span className="line-through">{r.label}</span> · removed, was suggested for {r.events.map((e) => e.title).join("; ")}</span>
                            <ActionForm action={setCleanRoom.bind(null, p.day, r.id, true)}>
                              <Submit variant="secondary" className="!px-2 !py-1 text-xs">Put back</Submit>
                            </ActionForm>
                          </li>
                        ))}
                      </ul>
                    )}
                    {pick === p.day && (
                      <div className="mt-3 border-t border-slate-100 pt-3">
                        {(() => {
                          const on = new Set(p.rooms.map((r) => r.id));
                          const maps = pictures
                            .map((m) => ({ id: m.id, name: [m.name, m.floor].filter(Boolean).join(" · "), src: `/files/${m.image}`, areas: drawn.filter((r) => r.mapId === m.id).map((r) => ({ id: r.id, name: r.name, dots: r.area!, on: on.has(r.id) })) }))
                            .filter((m) => m.areas.length);
                          return maps.length ? (
                            <MapPick day={p.day} maps={maps} />
                          ) : (
                            <p className="text-sm text-slate-600">No rooms are outlined on a map yet. <Link href="/map?type=rooms" className="font-medium text-brand hover:underline">Outline rooms on a floor plan</Link> and they can be picked here.</p>
                          );
                        })()}
                      </div>
                    )}
                    <ActionForm action={addCleanRoom.bind(null, p.day)} key={p.rooms.length} className="mt-3 flex items-center gap-2 border-t border-slate-100 pt-3">
                      <RoomSearch places={free} label={`Add a room on ${dayLabel(p.day)}`} />
                      <Submit variant="secondary" className="!px-3 !py-2">Add</Submit>
                    </ActionForm>
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
