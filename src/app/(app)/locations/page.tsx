import { addLocation, deleteLocation } from "@/app/actions/settings";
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
        title="Locations"
        action={
          <span className="flex flex-wrap gap-2">
            <Link href="/locations/groups" data-groups-link className={secondaryButtonClass}>Room groups</Link>
            <Link href="/locations/signs" data-signs className={secondaryButtonClass}>Print text-in signs</Link>
          </span>
        }
        subtitle={`${buildings.length} building${buildings.length === 1 ? "" : "s"} and areas, ${all.length - buildings.length} rooms. Open a room or building to keep its paint colours, lamps and roof access with it.`} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          {buildings.length === 0 && <Empty title="No locations yet">Add your first building on this page.</Empty>}
          {buildings.map((b) => {
            const rooms = all.filter((l) => l.parentId === b.id).sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }));
            return (
              <Card key={b.id}>
                <details data-building={b.name} open={buildings.length <= 3 || all.length <= 12}>
                  <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3">
                    <h2 className="font-semibold text-slate-900">{b.name}</h2>
                    <span className="flex items-center gap-3 text-sm text-slate-500">
                      <Link href={`/locations/${b.id}`} data-open-building className="font-medium text-brand hover:underline">
                        Open{kept(b.id)}
                      </Link>
                      {rooms.length === 0 ? "No rooms yet" : `${rooms.length} room${rooms.length === 1 ? "" : "s"}`}
                    </span>
                  </summary>
                  <ul className="divide-y divide-slate-100 border-t border-slate-100">
                    {rooms.map((r) => (
                      <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                        <Link href={`/locations/${r.id}`} data-open-room={r.name} className="min-w-0 flex-1 font-medium text-slate-900 hover:text-brand hover:underline">
                          {r.name}
                          <span className="font-normal text-slate-500">{kept(r.id)}</span>
                        </Link>
                        <ActionForm action={deleteLocation.bind(null, r.id)} className="text-right">
                          <Submit variant="link-danger">Remove</Submit>
                        </ActionForm>
                      </li>
                    ))}
                  </ul>
                  <ActionForm key={rooms.length} action={addLocation} className="border-t border-slate-100 px-4 py-3">
                    <input type="hidden" name="parentId" value={b.id} />
                    <div className="flex gap-2">
                      <input name="name" required maxLength={120} placeholder="Add a room" aria-label={`Add a room in ${b.name}`} className={inputClass} />
                      <Submit variant="secondary">Add</Submit>
                    </div>
                  </ActionForm>
                  {rooms.length === 0 && (
                    <ActionForm action={deleteLocation.bind(null, b.id)} className="border-t border-slate-100 px-4 py-2 text-right">
                      <Submit variant="link-danger">Remove {b.name}</Submit>
                    </ActionForm>
                  )}
                </details>
              </Card>
            );
          })}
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
