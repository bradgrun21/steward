import { eventsEnabled } from "@/lib/events-switch";
import { addLocation, deleteLocation } from "@/app/actions/settings";
import { GroupSummary } from "@/components/nested-list";
import { Icon } from "@/components/icon";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Empty, Field, PageHeader, inputClass, secondaryButtonClass } from "@/components/ui";
import Link from "next/link";
import { requireTab } from "@/lib/auth";
import { noteCounts } from "@/lib/capture-queries";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Locations" };

export default async function LocationsPage() {
  const { org } = await requireTab("locations");
  const [all, counts] = await Promise.all([locationOptions(org.id), noteCounts(org.id)]);
  const kept = (id: string) => (counts.get(id) ? ` · ${counts.get(id)} saved` : "");
  const buildings = all.filter((l) => !l.parentId);

  return (
    <>
      <PageHeader
        grouped
        title="Locations"
        action={
          <span className="flex flex-wrap gap-2">
            {eventsEnabled && <Link href="/locations/groups" data-groups-link className={secondaryButtonClass}>Room groups</Link>}
            <Link href="/locations/signs" data-signs className={secondaryButtonClass}>Print text-in signs</Link>
          </span>
        }
        subtitle={`${buildings.length} building${buildings.length === 1 ? "" : "s"} and areas, ${all.length - buildings.length} rooms.`} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          {buildings.length === 0 && <Empty title="No locations yet">Add your first building on this page.</Empty>}
          {buildings.length > 0 && <div className="st-tree">
            {buildings.map((b) => {
              const rooms = all.filter((l) => l.parentId === b.id).sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }));
              const saved = counts.get(b.id);
              return (
                <details key={b.id} className="st-branch" data-building={b.name} open={buildings.length <= 3 || all.length <= 12}>
                  <GroupSummary icon="buildings" title={b.name} count={rooms.length}
                    summary={[!rooms.length && "No rooms yet", saved && `${saved} saved`].filter(Boolean).join(" · ") || undefined}
                    action={<Link href={`/locations/${b.id}`} data-open-building className="st-link inline-flex min-h-11 items-center px-1">
                      Open<span className="sr-only"> {b.name}</span>
                    </Link>} />
                  <div className="st-contents">
                    {rooms.map((r) => (
                      <div key={r.id} className="st-child st-leaf !py-1.5">
                        <Link href={`/locations/${r.id}`} data-open-room={r.name}
                          className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm font-medium text-slate-900 hover:text-brand hover:underline">
                          <Icon name="home" className="size-4 text-slate-500" />
                          <span className="wrap-anywhere">{r.name}<span className="font-normal text-slate-500">{kept(r.id)}</span></span>
                        </Link>
                        <ActionForm action={deleteLocation.bind(null, r.id)} className="min-w-0 text-right">
                          <Submit variant="link-danger" confirm={`Remove “${r.name}” from ${b.name}?`}
                            className="inline-grid min-h-11 min-w-11 place-items-center rounded-xl text-slate-500! hover:bg-red-50 hover:text-red-700!">
                            <Icon name="trash" className="size-[17px]" />
                            <span className="sr-only">Remove {r.name}</span>
                          </Submit>
                        </ActionForm>
                      </div>
                    ))}
                    <ActionForm key={rooms.length} action={addLocation} className="st-child px-3 py-3 sm:px-4">
                      <input type="hidden" name="parentId" value={b.id} />
                      <div className="flex gap-2">
                        <input name="name" required maxLength={120} placeholder="Add a room" aria-label={`Add a room in ${b.name}`} className={inputClass} />
                        <Submit variant="secondary">Add</Submit>
                      </div>
                    </ActionForm>
                    {rooms.length === 0 && (
                      <ActionForm action={deleteLocation.bind(null, b.id)} className="st-child px-4 text-right">
                        <Submit variant="link-danger" confirm={`Remove “${b.name}”?`} className="min-h-11 wrap-anywhere">Remove {b.name}</Submit>
                      </ActionForm>
                    )}
                  </div>
                </details>
              );
            })}
          </div>}
        </div>
        <Card className="h-fit p-5">
          <h2 className="font-semibold text-slate-900">Add a building or area</h2>
          <ActionForm key={buildings.length} action={addLocation} className="mt-3 space-y-3">
            <Field label="Name">
              <input name="name" required maxLength={120} placeholder="e.g. Worship Center, Parking lot" className={inputClass} />
            </Field>
            <Submit>Add</Submit>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
