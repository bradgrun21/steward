import { notFound } from "next/navigation";
import { toggleCleaned } from "@/app/actions/cleaning";
import { ActionForm, Submit } from "@/components/action-form";
import { AreaMap } from "@/components/area-map";
import { Card } from "@/components/ui";
import { dayLabel, dayPlan, loadDay, mapsFor } from "@/lib/cleaning";
import { todayIn } from "@/lib/dates";

export const metadata = { title: "Cleaning list", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// What the cleaning vendor's link opens: one day's rooms, shaded on the floor
// plans, with a tick for each. It shows nothing else about the organisation.
export default async function CleaningDayPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await loadDay(token);
  if (!found) notFound();
  const { row, org } = found;
  const plan = await dayPlan(org, row.day);
  const { maps, notDrawn } = await mapsFor(org.id, plan.rooms.map((r) => r.id));
  const done = new Set(row.done);
  const left = plan.rooms.filter((r) => !done.has(r.id)).length;
  const today = todayIn(org.timezone);
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8">
      <p className="text-sm font-medium text-slate-500">{org.name} · Cleaning list</p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight">{dayLabel(row.day, true)}</h1>
      <p className="mt-1 text-sm text-slate-600" data-clean-summary>
        {plan.rooms.length === 0
          ? "No rooms are on the calendar for this day."
          : left === 0
            ? `All ${plan.rooms.length} room${plan.rooms.length === 1 ? "" : "s"} ticked off. Thank you.`
            : `${plan.rooms.length} room${plan.rooms.length === 1 ? "" : "s"} to clean, ${left} left.`}
        {row.day > today && " The calendar can still change; this page always shows the latest."}
      </p>

      {maps.map(({ map, areas }) => (
        <Card key={map.id} className="mt-5 p-4">
          <AreaMap
            src={`/c/${token}/map/${map.image}`}
            name={[map.name, map.floor].filter(Boolean).join(" · ")}
            areas={areas.map((a) => ({ ...a, name: done.has(a.id) ? `✓ ${a.name}` : a.name, faint: done.has(a.id) })).sort((a, b) => Number(b.faint) - Number(a.faint))}
          />
        </Card>
      ))}

      {plan.rooms.length > 0 && (
        <Card className="mt-5 p-2">
          <ul className="divide-y divide-slate-100" data-clean-rooms>
            {plan.rooms.map((r) => (
              <li key={r.id} data-clean-room={r.name} className="flex items-start gap-3 px-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className={`font-semibold ${done.has(r.id) ? "text-slate-400 line-through" : "text-slate-900"}`}>{r.name}</p>
                  <p className="text-sm text-slate-600">
                    {[r.building, r.freeFrom].filter(Boolean).join(" · ")}
                    {notDrawn.includes(r.id) && maps.length > 0 && " · not on the map"}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">{r.events.map((e) => `${e.title} (${e.when})`).join("; ")}</p>
                </div>
                <ActionForm action={toggleCleaned.bind(null, token, r.id)}>
                  <Submit variant={done.has(r.id) ? "secondary" : "primary"} className="!px-3 !py-2">
                    {done.has(r.id) ? "Undo" : "Cleaned"}
                  </Submit>
                </ActionForm>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="mt-6 text-center text-xs text-slate-400">Questions about this list? Reply to the message it came in.</p>
    </main>
  );
}
