import Link from "next/link";
import { and, asc, eq, gte } from "drizzle-orm";
import { disconnectCalendar, readCalendarNow, saveCleaning, sendCleaningDay, sendCleaningWeek, setEventRooms } from "@/app/actions/cleaning";
import { ActionForm, Submit } from "@/components/action-form";
import { AreaMap } from "@/components/area-map";
import { CopyButton } from "@/components/copy-button";
import { PrintButton } from "@/components/print-button";
import { Card, Empty, Field, PageHeader, Tag, inputClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import type { CalendarEventRow } from "@/db/schema";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { hourLabel } from "@/lib/brief-rules";
import { DAYS_AHEAD, SEND_HOURS, clock, dayLabel, dayLink, dayPlan, ensureDay, mapsFor, mondayOf, nextMonday, reviewOn, timing, NOTICE_HOURS, WEEKDAYS } from "@/lib/cleaning";
import { addDays, formatDateTime, isValidDate, todayIn } from "@/lib/dates";
import { localParts, zonedToUtc } from "@/lib/ics";
import { emailConfigured } from "@/lib/notify";
import { locationOptions } from "@/lib/queries";
import { smsConfigured } from "@/lib/sms";

export const metadata = { title: "Cleaning" };

const { calendarEvents, vendors, roomGroups, cleaningDays } = schema;

type Place = { id: string; label: string };

/** Tick the rooms an event uses. Shown for events to check, and behind "Change rooms" for the rest. */
function RoomPicker({ e, places, groups, remember }: { e: CalendarEventRow; places: Place[]; groups: { id: string; name: string; count: number }[]; remember: boolean }) {
  return (
    <ActionForm action={setEventRooms.bind(null, e.id)} className="mt-2 space-y-2">
      {groups.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-white p-3" data-pick-groups>
          {groups.map((g) => (
            <label key={g.id} className="flex items-center gap-2 text-sm font-medium text-slate-800">
              <input type="checkbox" name="group" value={g.id} className="h-4 w-4 rounded border-slate-300" />
              {g.name} <span className="font-normal text-slate-500">({g.count} room{g.count === 1 ? "" : "s"})</span>
            </label>
          ))}
        </div>
      )}
      <div className="grid max-h-56 gap-x-4 gap-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-2">
        {places.map((p) => (
          <label key={p.id} className="flex items-center gap-2 text-sm text-slate-800">
            <input type="checkbox" name="room" value={p.id} defaultChecked={e.roomIds.includes(p.id)} className="h-4 w-4 rounded border-slate-300" />
            {p.label}
          </label>
        ))}
      </div>
      {remember && (
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" name="remember" defaultChecked className="h-4 w-4 rounded border-slate-300" />
          Remember this for events worded the same way
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Submit className="!px-3 !py-1.5">Save rooms</Submit>
        <Submit variant="secondary" className="!px-3 !py-1.5" name="none" value="1">Nothing to clean</Submit>
      </div>
    </ActionForm>
  );
}

export default async function CleaningPage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const { org, user } = await requireTab("calendar");
  const admin = user.role === "admin";
  const sp = await searchParams;
  const s = org.cleaning ?? {};
  const today = todayIn(org.timezone);
  const day = sp.day && isValidDate(sp.day) && sp.day >= addDays(today, -1) && sp.day <= addDays(today, DAYS_AHEAD) ? sp.day : today;
  const db = await getDb();
  const connected = !!s.feed;
  const [places, vendorList, base] = await Promise.all([
    locationOptions(org.id),
    db.select({ id: vendors.id, name: vendors.name, email: vendors.email, phone: vendors.phone, smsConsentAt: vendors.smsConsentAt }).from(vendors).where(eq(vendors.orgId, org.id)).orderBy(asc(vendors.name)),
    baseUrl(),
  ]);
  const groups = (await db.select().from(roomGroups).where(eq(roomGroups.orgId, org.id)).orderBy(asc(roomGroups.name))).map((g) => ({ id: g.id, name: g.name, count: g.roomIds.filter((id) => places.some((p) => p.id === id)).length }));
  const vendor = vendorList.find((v) => v.id === s.vendorId) ?? null;
  // the day strip: today to the end of next week first, then a week at a time
  const firstEnd = addDays(nextMonday(today), 6);
  const stripStart = day <= firstEnd ? today : mondayOf(day);
  const stripEnd = stripStart === today ? firstEnd : addDays(stripStart, 6);
  const week: string[] = [];
  for (let d = stripStart; d <= stripEnd && d <= addDays(today, DAYS_AHEAD); d = addDays(d, 1)) week.push(d);
  const earlier = stripStart === today ? null : addDays(stripStart, -7) <= firstEnd ? today : addDays(stripStart, -7);
  const later = addDays(stripEnd, 1) <= addDays(today, DAYS_AHEAD) ? addDays(stripEnd, 1) : null;
  const tm = timing(s);
  const [plans, upcoming] = connected
    ? await Promise.all([
        Promise.all(week.map((d) => dayPlan(org, d))),
        db.select().from(calendarEvents).where(and(eq(calendarEvents.orgId, org.id), gte(calendarEvents.endsAt, zonedToUtc(today, "00:00", org.timezone)))).orderBy(asc(calendarEvents.startsAt)),
      ])
    : [[], []];
  const plan = connected ? (plans.find((p) => p.day === day) ?? (await dayPlan(org, day))) : null;
  const toCheck = upcoming.filter((e) => !e.roomIds.length && !e.fixed);
  const shaded = plan ? await mapsFor(org.id, plan.rooms.map((r) => r.id)) : { maps: [], notDrawn: [] };
  const row = plan && plan.rooms.length ? await ensureDay(org.id, day) : null;
  const done = new Set(row?.done ?? []);
  const monday = nextMonday(today);
  const nextRows = connected ? await db.select({ day: cleaningDays.day, approvedAt: cleaningDays.approvedAt }).from(cleaningDays).where(and(eq(cleaningDays.orgId, org.id), gte(cleaningDays.day, monday))) : [];
  const nextWaiting = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).some((d) => !nextRows.some((r) => r.day === d && r.approvedAt));
  const whenOf = (e: CalendarEventRow) => {
    const a = localParts(e.startsAt, org.timezone);
    return `${dayLabel(a.date)}${e.allDay ? ", all day" : `, ${clock(a.time)} to ${clock(localParts(e.endsAt, org.timezone).time)}`}`;
  };

  return (
    <>
      <div className="no-print">
        <PageHeader
          title="Cleaning"
          subtitle="The rooms your calendar says are in use each day, shaded on the map, ready to send to the cleaning vendor."
          action={connected ? <PrintButton /> : undefined}
        />
      </div>

      {!connected ? (
        <Empty title="Connect your calendar to start">
          Paste your calendar&apos;s private subscribe link below. Steward reads it every hour and looks for your room names in each event.
        </Empty>
      ) : (
        <>
          {s.syncError && (
            <p className="no-print mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950" data-sync-error>
              The calendar couldn&apos;t be read last time: {s.syncError} What&apos;s below is from the last good read.
            </p>
          )}
          {admin && (
            <p className={`no-print mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${nextWaiting && reviewOn(s) ? "border-amber-200 bg-amber-50 text-amber-950" : "border-slate-200 bg-white text-slate-700"}`} data-review-banner>
              <span>
                {!reviewOn(s)
                  ? "Add or remove rooms for any day before it goes."
                  : nextWaiting
                    ? `Next week (${dayLabel(monday)} to ${dayLabel(addDays(monday, 6))}) is waiting for your approval. Nothing goes to the vendor until it is approved.`
                    : "Next week is approved."}
                {reviewOn(s) && plan && !plan.approvedAt && day >= today && ` ${day === today ? "Today" : dayLabel(day)} isn't approved yet.`}
              </span>
              <Link href={day < monday ? "/cleaning/review?week=this" : `/cleaning/review?from=${mondayOf(day)}`} className="font-semibold text-brand hover:underline">Review, add or remove rooms</Link>
            </p>
          )}
          <nav aria-label="Day" className="no-print mb-4 flex gap-2 overflow-x-auto pb-1" data-days>
            {earlier && <Link href={`/cleaning?day=${earlier}`} data-earlier className="shrink-0 self-stretch rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">‹ Earlier</Link>}
            {week.map((d, i) => {
              const n = plans[i]?.rooms.length ?? 0;
              return (
                <Link
                  key={d}
                  href={`/cleaning?day=${d}`}
                  aria-current={d === day ? "date" : undefined}
                  data-day={d}
                  className={`shrink-0 rounded-lg border px-3 py-2 text-center text-sm ${d === day ? "border-brand bg-brand-soft text-brand-dark" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}
                >
                  <span className="block font-semibold">{d === today ? "Today" : dayLabel(d)}</span>
                  <span className="block text-xs">{n ? `${n} room${n === 1 ? "" : "s"}` : "None"}</span>
                </Link>
              );
            })}
            {later && <Link href={`/cleaning?day=${later}`} data-later className="shrink-0 self-stretch rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Later ›</Link>}
          </nav>

          <div data-cleaning-day={day}>
          <Card className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">{dayLabel(day, true)}</h2>
                <p className="text-sm text-slate-600">
                  {plan!.rooms.length ? `${plan!.rooms.length} room${plan!.rooms.length === 1 ? "" : "s"} to clean` : "No rooms to clean on this day."}
                  {row && done.size > 0 && ` · ${[...done].filter((id) => plan!.rooms.some((r) => r.id === id)).length} ticked off by the vendor`}
                  {row?.sentAt && ` · sent ${formatDateTime(row.sentAt, org.timezone)}`}
                </p>
              </div>
              {row && (
                <div className="no-print flex flex-wrap items-center gap-2">
                  {admin && vendor && (
                    <ActionForm action={sendCleaningDay.bind(null, day)}>
                      <Submit confirm={`Send ${dayLabel(day)}'s list to ${vendor.name}?`}>{row.sentAt ? "Send again" : `Send to ${vendor.name}`}</Submit>
                    </ActionForm>
                  )}
                  <CopyButton text={dayLink(base, row.token)} label="Copy the vendor's link" />
                  <a href={dayLink(base, row.token)} target="_blank" rel="noreferrer" data-vendor-link className="text-sm font-medium text-brand hover:underline">See what they see</a>
                </div>
              )}
            </div>
            {admin && !vendor && plan!.rooms.length > 0 && <p className="no-print mt-2 text-sm text-amber-800">Choose the cleaning vendor under Settings below to send this.</p>}

            {shaded.maps.length > 0 && (
              <div className="mt-4 space-y-4">
                {shaded.maps.map(({ map, areas }) => (
                  <AreaMap
                    key={map.id}
                    src={`/files/${map.image}`}
                    name={[map.name, map.floor].filter(Boolean).join(" · ")}
                    areas={areas.map((a) => ({ ...a, name: done.has(a.id) ? `✓ ${a.name}` : a.name, faint: done.has(a.id) })).sort((a, b) => Number(b.faint) - Number(a.faint))}
                  />
                ))}
              </div>
            )}
            {plan!.rooms.length > 0 && (
              <ul className="mt-4 divide-y divide-slate-100 border-t border-slate-100" data-rooms-to-clean>
                {plan!.rooms.map((r) => (
                  <li key={r.id} data-room={r.name} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5">
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-900">{r.label}</span>
                      <span className="block text-sm text-slate-600">{r.added ? "Added by staff" : r.events.map((e) => `${e.title} (${e.when})`).join("; ")}</span>
                    </div>
                    <span className="flex items-center gap-2 text-sm text-slate-600">
                      {!r.added && r.freeFrom}
                      {done.has(r.id) && <Tag>Cleaned</Tag>}
                      {shaded.notDrawn.includes(r.id) && (
                        <Link href="/map?type=rooms" className="no-print font-medium text-amber-800 hover:underline">Not on a map yet</Link>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {plan!.events.length > 0 && (
            <details className="no-print mt-4 rounded-xl border border-slate-200 bg-white px-5 py-3" data-day-events>
              <summary className="cursor-pointer text-sm font-semibold text-slate-900">
                {plan!.events.length} event{plan!.events.length === 1 ? "" : "s"} on the calendar this day
              </summary>
              <ul className="mt-2 divide-y divide-slate-100">
                {plan!.events.map((e) => (
                  <li key={e.id} className="py-2.5" data-event={e.title}>
                    <p className="text-sm font-medium text-slate-900">{e.title}</p>
                    <p className="text-xs text-slate-500">{[whenOf(e), e.location].filter(Boolean).join(" · ")}</p>
                    <p className="mt-0.5 text-sm text-slate-700">
                      {e.roomIds.length ? e.roomIds.map((id) => places.find((p) => p.id === id)?.label).filter(Boolean).join(", ") : e.fixed ? "Nothing to clean" : "No rooms found yet"}
                    </p>
                    <details className="mt-1">
                      <summary className="cursor-pointer text-sm font-medium text-brand">Change rooms</summary>
                      <RoomPicker e={e} places={places} groups={groups} remember={false} />
                    </details>
                  </li>
                ))}
              </ul>
            </details>
          )}
          </div>

          {toCheck.length > 0 && (
            <Card className="no-print mt-6 p-5">
              <div data-to-check>
                <h2 className="font-semibold text-slate-900">Check these · {toCheck.length}</h2>
                <p className="mt-1 text-sm text-slate-500">
                  No room name was recognised in these events. Tick the rooms once and Steward remembers the wording. If a room is just called something else on the calendar, add that name to the room under Buildings, or make a <Link href="/locations/groups" className="font-medium text-brand hover:underline">group</Link> for names like “Kids wing” that mean several rooms.
                </p>
                <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
                  {toCheck.slice(0, 15).map((e) => (
                    <li key={e.id} className="py-3" data-check={e.title}>
                      <p className="text-sm font-semibold text-slate-900">{e.title}</p>
                      <p className="text-xs text-slate-500">{whenOf(e)}</p>
                      {(e.location || e.description) && (
                        <p className="mt-1 line-clamp-6 whitespace-pre-wrap rounded bg-slate-50 px-2 py-1 text-sm text-slate-700">{[e.location, e.description.replace(/<[^>]+>/g, " ")].join("\n").split("\n").map((l) => l.trim()).filter(Boolean).join("\n")}</p>
                      )}
                      {e.unsure.length > 0 && <p className="mt-1 text-sm text-amber-800">“{e.unsure.join("”, “")}” is the name of more than one room. Tick the right one.</p>}
                      <RoomPicker e={e} places={places} groups={groups} remember />
                    </li>
                  ))}
                </ul>
                {toCheck.length > 15 && <p className="mt-2 text-sm text-slate-500">And {toCheck.length - 15} more. Fixing the wording above usually clears several at once.</p>}
              </div>
            </Card>
          )}
        </>
      )}

      {admin && (
        <Card className="no-print mt-8 p-5">
          <div data-cleaning-settings>
            <h2 className="font-semibold text-slate-900">Settings</h2>
            <ActionForm action={saveCleaning} className="mt-3 space-y-4">
              <Field label="Calendar subscribe link" hint={connected ? "A calendar is connected. Leave this empty to keep it, or paste a new link to replace it. The link is stored encrypted and never shown again." : "In your calendar's sharing settings, look for “Subscribe”, “iCal” or “Secret address in iCal format”. It starts with https:// or webcal://."}>
                <input name="feed" type="url" inputMode="url" autoComplete="off" maxLength={1000} placeholder={connected ? "Connected" : "https://…/calendar.ics"} className={inputClass} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Cleaning vendor">
                  <select name="vendorId" defaultValue={s.vendorId ?? ""} className={inputClass}>
                    <option value="">Not chosen</option>
                    {vendorList.map((v) => (
                      <option key={v.id} value={v.id}>{v.name}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Send each day's list at">
                  <select name="hour" defaultValue={String(s.hour ?? 7)} className={inputClass}>
                    {SEND_HOURS.map((h) => (
                      <option key={h} value={h}>{hourLabel(h)}</option>
                    ))}
                  </select>
                </Field>
              </div>
              <label className="flex items-start gap-2 text-sm text-slate-800">
                <input type="checkbox" name="auto" defaultChecked={!!s.auto} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                <span>Send each day&apos;s list on its own. Leave this off to look it over and press Send yourself.</span>
              </label>
              <fieldset className="rounded-lg border border-slate-200 p-3" data-auto-settings>
                <legend className="px-1 text-sm font-semibold text-slate-900">Approval</legend>
                <label className="flex items-start gap-2 text-sm text-slate-800">
                  <input type="checkbox" name="review" defaultChecked={reviewOn(s)} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                  <span>An admin approves the rooms first. Nothing is sent on its own until a day is approved.</span>
                </label>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-800">
                  <span>Email admins to look over next week every</span>
                  <select name="askDay" defaultValue={String(tm.askDay)} aria-label="Day admins are asked" className={`${inputClass} !w-auto`}>
                    {WEEKDAYS.map((w, i) => (<option key={w} value={i}>{w}</option>))}
                  </select>
                  <span>at</span>
                  <select name="askHour" defaultValue={String(tm.askHour)} aria-label="Hour admins are asked" className={`${inputClass} !w-auto`}>
                    {NOTICE_HOURS.map((h) => (<option key={h} value={h}>{hourLabel(h)}</option>))}
                  </select>
                </div>
              </fieldset>
              <fieldset className="rounded-lg border border-slate-200 p-3">
                <legend className="px-1 text-sm font-semibold text-slate-900">Week ahead</legend>
                <label className="flex items-start gap-2 text-sm text-slate-800">
                  <input type="checkbox" name="weekly" defaultChecked={!!s.weekly} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                  <span>Email the vendor the coming week (Monday to Sunday), so they can plan heavier days.</span>
                </label>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-800">
                  <span>Send it every</span>
                  <select name="weekDay" defaultValue={String(tm.weekDay)} aria-label="Day the week ahead is sent" className={`${inputClass} !w-auto`}>
                    {WEEKDAYS.map((w, i) => (<option key={w} value={i}>{w}</option>))}
                  </select>
                  <span>at</span>
                  <select name="weekHour" defaultValue={String(tm.weekHour)} aria-label="Hour the week ahead is sent" className={`${inputClass} !w-auto`}>
                    {NOTICE_HOURS.map((h) => (<option key={h} value={h}>{hourLabel(h)}</option>))}
                  </select>
                </div>
              </fieldset>
              {vendor && !vendor.email && <p className="text-sm text-amber-800">{vendor.name} has no email address saved, so only texts can go.</p>}
              {vendor && vendor.phone && !vendor.smsConsentAt && <p className="text-sm text-amber-800">{vendor.name} hasn&apos;t agreed to texts yet, so the list goes by email only.</p>}
              {!emailConfigured() && <p className="text-sm text-amber-800">Email isn&apos;t set up on this server, so emails won&apos;t go.</p>}
              {!smsConfigured() && <p className="text-sm text-amber-800">Texting isn&apos;t switched on, so texts won&apos;t go.</p>}
              <Submit>Save</Submit>
            </ActionForm>
            {connected && (
              <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4 text-sm text-slate-600">
                <span data-synced>{s.syncedAt ? `Calendar last read ${formatDateTime(new Date(s.syncedAt), org.timezone)}. It re-reads every hour.` : "The calendar hasn't been read yet."}</span>
                <ActionForm action={readCalendarNow}>
                  <Submit variant="secondary" className="!px-3 !py-1.5">Read it now</Submit>
                </ActionForm>
                {vendor && (
                  <ActionForm action={sendCleaningWeek}>
                    <Submit variant="secondary" className="!px-3 !py-1.5" confirm={`Email the week ahead to ${vendor.name} now?`}>Send the week ahead now</Submit>
                  </ActionForm>
                )}
                <ActionForm action={disconnectCalendar}>
                  <Submit variant="link-danger" confirm="Disconnect the calendar? Its events are removed from Steward; your calendar itself isn't touched.">Disconnect</Submit>
                </ActionForm>
              </div>
            )}
          </div>
        </Card>
      )}
    </>
  );
}
