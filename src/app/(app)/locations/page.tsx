import { addLocation, deleteLocation } from "@/app/actions/settings";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Empty, Field, PageHeader, inputClass } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import Link from "next/link";
import { listBook } from "@/lib/book-queries";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Locations" };

export default async function LocationsPage() {
  const { org } = await requireTab("locations");
  const [all, book] = await Promise.all([locationOptions(org.id), listBook(org.id)]);
  const notes = (id: string) => book.filter((i) => i.locationId === id).length;
  const buildings = all.filter((l) => !l.parentId);

  return (
    <>
      <PageHeader title="Locations" subtitle={`${buildings.length} building${buildings.length === 1 ? "" : "s"} and areas, ${all.length - buildings.length} rooms. Tap a building to see its rooms.`} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          {buildings.length === 0 && <Empty title="No locations yet">Add your first building on this page.</Empty>}
          {buildings.map((b) => {
            const rooms = all.filter((l) => l.parentId === b.id).sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }));
            const inBuilding = notes(b.id) + rooms.reduce((n, r) => n + notes(r.id), 0);
            return (
              <Card key={b.id}>
                <details data-building={b.name} open={buildings.length <= 3 || all.length <= 12}>
                  <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3">
                    <h2 className="font-semibold text-slate-900">{b.name}</h2>
                    <span className="flex items-center gap-3 text-sm text-slate-500">
                      {inBuilding > 0 && (
                        <Link href={`/book?at=${b.id}`} data-building-book className="font-medium text-brand hover:underline">
                          {inBuilding} in the book
                        </Link>
                      )}
                      {rooms.length === 0 ? "No rooms yet" : `${rooms.length} room${rooms.length === 1 ? "" : "s"}`}
                    </span>
                  </summary>
                  <ul className="divide-y divide-slate-100 border-t border-slate-100">
                    {rooms.map((r) => (
                      <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                        <span className="min-w-0 flex-1">{r.name}</span>
                        <Link href={notes(r.id) ? `/book?at=${r.id}` : `/book/new?at=${r.id}`} data-room-book className="shrink-0 text-xs font-medium text-brand hover:underline">
                          {notes(r.id) ? `${notes(r.id)} in the book` : "Add to book"}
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
