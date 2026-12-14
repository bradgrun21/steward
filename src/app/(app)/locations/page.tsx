import { addLocation, deleteLocation } from "@/app/actions/settings";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Empty, Field, PageHeader, inputClass } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Locations" };

export default async function LocationsPage() {
  const { org } = await requireTab("locations");
  const all = await locationOptions(org.id);
  const buildings = all.filter((l) => !l.parentId);

  return (
    <>
      <PageHeader title="Locations" subtitle="Buildings and outdoor areas, and the rooms inside them." />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          {buildings.length === 0 && <Empty title="No locations yet">Add your first building on this page.</Empty>}
          {buildings.map((b) => {
            const rooms = all.filter((l) => l.parentId === b.id);
            return (
              <Card key={b.id}>
                <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
                  <h2 className="font-semibold text-slate-900">{b.name}</h2>
                  {rooms.length === 0 && (
                    <ActionForm action={deleteLocation.bind(null, b.id)}>
                      <Submit variant="link-danger">Remove</Submit>
                    </ActionForm>
                  )}
                </div>
                <ul className="divide-y divide-slate-100">
                  {rooms.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                      <span>{r.name}</span>
                      <ActionForm action={deleteLocation.bind(null, r.id)} className="text-right">
                        <Submit variant="link-danger">Remove</Submit>
                      </ActionForm>
                    </li>
                  ))}
                </ul>
                <ActionForm key={rooms.length} action={addLocation} className="px-4 py-3">
                  <input type="hidden" name="parentId" value={b.id} />
                  <div className="flex gap-2">
                    <input name="name" required maxLength={120} placeholder="Add a room" aria-label={`Add a room in ${b.name}`} className={inputClass} />
                    <Submit variant="secondary">Add</Submit>
                  </div>
                </ActionForm>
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
