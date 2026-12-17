import Link from "next/link";
import { eq } from "drizzle-orm";
import { addCleanRoom, approveCleaning, setCleanRoom } from "@/app/actions/cleaning";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Empty, PageHeader, Tag, inputClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { dayLabel, dayPlan, nextMonday, reviewOn } from "@/lib/cleaning";
import { addDays, formatDateTime, todayIn } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Review cleaning" };

// Where an admin looks over the rooms Steward suggests for each day, adds or
// removes rooms, and approves them before anything goes to the vendor.
export default async function CleaningReviewPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const { org } = await requireAdmin();
  const sp = await searchParams;
  const s = org.cleaning ?? {};
  const today = todayIn(org.timezone);
  const monday = nextMonday(today);
  const thisWeek = sp.week === "this";
  const days = thisWeek ? Array.from({ length: 7 }, (_, i) => addDays(today, i)).filter((d) => d < monday) : Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const db = await getDb();
  const [places, plans, [vendor]] = await Promise.all([
    locationOptions(org.id),
    Promise.all(days.map((d) => dayPlan(org, d))),
    s.vendorId ? db.select({ name: schema.vendors.name }).from(schema.vendors).where(eq(schema.vendors.id, s.vendorId)) : Promise.resolve([]),
  ]);
  const waiting = plans.filter((p) => !p.approvedAt).length;
  const total = plans.reduce((n, p) => n + p.rooms.length, 0);
  const willEmail = !thisWeek && !!s.weekly && !!vendor && s.weekSentFor !== monday;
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
          <nav aria-label="Week" className="mb-4 flex flex-wrap items-center gap-2">
            <Link href="/cleaning/review" className={tab(!thisWeek)} aria-current={!thisWeek ? "page" : undefined}>Next week · {dayLabel(monday)} to {dayLabel(addDays(monday, 6))}</Link>
            <Link href="/cleaning/review?week=this" className={tab(thisWeek)} aria-current={thisWeek ? "page" : undefined}>Rest of this week</Link>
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
                    {willEmail ? `Approve the week and email ${vendor!.name}` : thisWeek ? "Approve the rest of this week" : "Approve the week"}
                  </Submit>
                </ActionForm>
              )}
            </div>
            {!thisWeek && s.weekSentFor === monday && <p className="mt-2 text-sm text-slate-500">The week-ahead email for this week has been sent. Changes you make now still show on each day&apos;s link.</p>}
          </Card>

          <div className="space-y-4">
            {plans.map((p) => {
              const free = places.filter((pl) => !p.rooms.some((r) => r.id === pl.id));
              return (
                <Card key={p.day} className="p-5">
                  <div data-review-day={p.day}>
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
                      {p.approvedAt ? (
                        <span data-approved><Tag>Approved {formatDateTime(p.approvedAt, org.timezone)}</Tag></span>
                      ) : (
                        <ActionForm action={approveCleaning.bind(null, p.day, 1)}>
                          <Submit variant="secondary" className="!px-3 !py-1.5">Approve this day</Submit>
                        </ActionForm>
                      )}
                    </div>

                    {p.rooms.length > 0 && (
                      <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
                        {p.rooms.map((r) => (
                          <li key={r.id} data-review-room={r.name} className="flex items-center justify-between gap-3 py-2">
                            <div className="min-w-0">
                              <span className="font-medium text-slate-900">{r.label}</span>
                              <span className="block text-sm text-slate-600">{r.added ? "Added by staff" : `${r.events.map((e) => `${e.title} (${e.when})`).join("; ")} · ${r.freeFrom}`}</span>
                            </div>
                            <ActionForm action={setCleanRoom.bind(null, p.day, r.id, false)}>
                              <Submit variant="link-danger">Remove</Submit>
                            </ActionForm>
                          </li>
                        ))}
                      </ul>
                    )}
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
                    <ActionForm action={addCleanRoom.bind(null, p.day)} className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                      <select name="room" defaultValue="" aria-label={`Add a room on ${dayLabel(p.day)}`} className={`${inputClass} !w-auto min-w-0 max-w-full flex-1`}>
                        <option value="">Add a room…</option>
                        {free.map((pl) => (
                          <option key={pl.id} value={pl.id}>{pl.label}</option>
                        ))}
                      </select>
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
