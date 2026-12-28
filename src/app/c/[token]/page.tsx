import { eventsEnabled } from "@/lib/events-switch";
import { notFound } from "next/navigation";
import { toggleCleaned } from "@/app/actions/cleaning";
import { ActionForm, Submit } from "@/components/action-form";
import { AreaMap } from "@/components/area-map";
import { Card } from "@/components/ui";
import { VendorTeam } from "@/components/vendor-team";
import { dayLabel, dayPlan, loadDay, mapsFor } from "@/lib/cleaning";
import { todayIn } from "@/lib/dates";
import { teamFor, teamLink } from "@/lib/vendor-team";

export const metadata = { title: "Cleaning list", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// What the cleaning vendor's link opens: one day's rooms, shaded on the floor
// plans, with a tick for each. It shows nothing else about the organisation.
export default async function CleaningDayPage({ params }: { params: Promise<{ token: string }> }) {
  if (!eventsEnabled) notFound();
  const { token } = await params;
  const found = await loadDay(token);
  if (!found) notFound();
  const { row, org } = found;
  const plan = await dayPlan(org, row.day);
  const { maps, notDrawn } = await mapsFor(org.id, plan.rooms.map((r) => r.id));
  const done = new Set(row.done);
  const left = plan.rooms.filter((r) => !done.has(r.id)).length;
  const today = todayIn(org.timezone);
  const link = await teamLink("c", token);
  const team = link ? await teamFor(link.vendor) : [];
  // each map with its own rooms right under it; rooms not drawn on any map go last, by building
  const onMap = new Set<string>();
  const sections: { key: string; title: string; map: (typeof maps)[number] | null; rooms: typeof plan.rooms }[] = maps.map((m) => {
    const rooms = plan.rooms.filter((r) => !onMap.has(r.id) && m.areas.some((a) => a.id === r.id));
    for (const r of rooms) onMap.add(r.id);
    return { key: m.map.id, title: [m.map.name, m.map.floor].filter(Boolean).join(" · "), map: m, rooms };
  });
  const rest = plan.rooms.filter((r) => notDrawn.includes(r.id));
  for (const b of [...new Set(rest.map((r) => r.building ?? ""))]) {
    sections.push({ key: `b-${b}`, title: `${b || "Other rooms"}${maps.length ? " · not on a map" : ""}`, map: null, rooms: rest.filter((r) => (r.building ?? "") === b) });
  }
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8">
      <p className="text-sm font-medium text-slate-500">{org.name} · Cleaning list</p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight">{dayLabel(row.day, true)}</h1>
      <p className="mt-1 text-sm text-slate-600" data-clean-summary>
        {plan.rooms.length === 0
          ? "No rooms to clean on this day."
          : left === 0
            ? `All ${plan.rooms.length} room${plan.rooms.length === 1 ? "" : "s"} ticked off. Thank you.`
            : `${plan.rooms.length} room${plan.rooms.length === 1 ? "" : "s"} to clean, ${left} left.`}
        {row.day > today && " The calendar can still change; this page always shows the latest."}
      </p>

      {link && <VendorTeam kind="c" token={token} team={team} what="this cleaning list" />}

      {sections.map((sec) => (
        <Card key={sec.key} className="mt-5 p-4">
          <div data-clean-section={sec.title}>
            {sec.map ? (
              <AreaMap
                src={`/c/${token}/map/${sec.map.map.image}`}
                name={sec.title}
                areas={sec.map.areas.map((a) => ({ ...a, name: done.has(a.id) ? `✓ ${a.name}` : a.name, faint: done.has(a.id) })).sort((a, b) => Number(b.faint) - Number(a.faint))}
              />
            ) : (
              <h2 className="px-1 text-sm font-semibold text-slate-900">{sec.title}</h2>
            )}
            <ul className="mt-2 divide-y divide-slate-100 border-t border-slate-100" data-clean-rooms>
              {sec.rooms.map((r) => (
                <li key={r.id} data-clean-room={r.name} className="flex items-start gap-3 px-1 py-3">
                  <div className="min-w-0 flex-1">
                    <p className={`font-semibold ${done.has(r.id) ? "text-slate-400 line-through" : "text-slate-900"}`}>{r.name}</p>
                    <p className="text-sm text-slate-600">{[sec.map ? null : r.building, r.added ? null : r.freeFrom].filter(Boolean).join(" · ")}</p>
                    {r.events.map((e, i) => (<p key={i} className="mt-0.5 text-xs text-slate-500">{e.title} ({e.when})</p>))}
                    {r.tasks.length > 0 && (
                      <ul className="mt-1.5 flex flex-wrap gap-1.5" data-room-tasks>
                        {r.tasks.map((t) => (
                          <li key={t} className={`rounded-full border px-2 py-0.5 text-xs font-medium ${done.has(r.id) ? "border-slate-200 text-slate-400" : "border-slate-300 bg-slate-50 text-slate-700"}`}>{t}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <ActionForm action={toggleCleaned.bind(null, token, r.id)}>
                    <Submit variant={done.has(r.id) ? "secondary" : "primary"} className="!px-3 !py-2">
                      {done.has(r.id) ? "Undo" : "Cleaned"}
                    </Submit>
                  </ActionForm>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      ))}
      <p className="mt-6 text-center text-xs text-slate-400">Questions about this list? Reply to the message it came in.</p>
    </main>
  );
}
