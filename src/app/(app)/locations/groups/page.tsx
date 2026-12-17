import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { removeGroup, saveGroup } from "@/app/actions/cleaning";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Empty, Field, PageHeader, inputClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import type { RoomGroup } from "@/db/schema";
import { requireTab } from "@/lib/auth";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Room groups" };

type Place = { id: string; name: string; parentId: string | null };

function GroupForm({ group, buildings, rooms }: { group: RoomGroup | null; buildings: Place[]; rooms: Place[] }) {
  const has = (id: string) => !!group?.roomIds.includes(id);
  return (
    <ActionForm action={saveGroup.bind(null, group?.id ?? null)} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Group name">
          <input name="name" required maxLength={60} defaultValue={group?.name ?? ""} placeholder="e.g. Kids wing" className={inputClass} />
        </Field>
        <Field label="Also called (optional)" hint="Other ways the calendar says it, separated by commas.">
          <input name="aliases" maxLength={800} defaultValue={(group?.aliases ?? []).join(", ")} placeholder="e.g. Children's ministry area" className={inputClass} />
        </Field>
      </div>
      <div className="max-h-80 space-y-3 overflow-y-auto rounded-lg border border-slate-200 bg-white p-3">
        {buildings.map((b) => {
          const inside = rooms.filter((r) => r.parentId === b.id);
          return (
            <fieldset key={b.id}>
              <legend className="text-xs font-semibold uppercase tracking-wide text-slate-500">{b.name}</legend>
              <div className="mt-1 grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
                {[...(inside.length ? [] : [b]), ...inside].map((r) => (
                  <label key={r.id} className="flex items-center gap-2 text-sm text-slate-800">
                    <input type="checkbox" name="room" value={r.id} defaultChecked={has(r.id)} className="h-4 w-4 rounded border-slate-300" />
                    {r.id === b.id ? `${r.name} (the whole area)` : r.name}
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
      </div>
      <Submit variant={group ? "secondary" : "primary"}>{group ? "Save" : "Add group"}</Submit>
    </ActionForm>
  );
}

// Named sets of rooms. An event on the calendar that names the group uses every room in it.
export default async function RoomGroupsPage() {
  const { org } = await requireTab("locations");
  const db = await getDb();
  const [all, groups] = await Promise.all([locationOptions(org.id), db.select().from(schema.roomGroups).where(eq(schema.roomGroups.orgId, org.id)).orderBy(asc(schema.roomGroups.name))]);
  const sorted = [...all].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const buildings = sorted.filter((l) => !l.parentId);
  const rooms = sorted.filter((l) => l.parentId);
  const label = (id: string) => all.find((l) => l.id === id)?.label;
  return (
    <>
      <PageHeader
        title="Room groups"
        subtitle="Name a set of rooms once, like “Kids wing” or “Sunday setup”. When the calendar names the group, every room in it goes on that day's cleaning list."
        back={{ href: "/locations", label: "Locations" }}
      />
      {all.length === 0 ? (
        <Empty title="Add your rooms first">
          Groups are made from the rooms under <Link href="/locations" className="font-medium text-brand hover:underline">Locations</Link>.
        </Empty>
      ) : (
        <div className="space-y-6">
          {groups.map((g) => {
            const names = g.roomIds.map(label).filter((n): n is string => !!n).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
            return (
              <Card key={g.id} className="p-5">
                <div data-group={g.name}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="font-semibold text-slate-900">
                        {g.name} <span className="font-normal text-slate-500">· {names.length} room{names.length === 1 ? "" : "s"}</span>
                      </h2>
                      {g.aliases.length > 0 && <p className="text-sm text-slate-500">Also called: {g.aliases.join(", ")}</p>}
                      <p className="mt-1 text-sm text-slate-700">{names.join(", ") || "Its rooms have been removed."}</p>
                    </div>
                    <ActionForm action={removeGroup.bind(null, g.id)}>
                      <Submit variant="link-danger" confirm={`Remove the group “${g.name}”? The rooms themselves are kept.`}>Remove</Submit>
                    </ActionForm>
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-sm font-medium text-brand">Change name or rooms</summary>
                    <div className="mt-3">
                      <GroupForm group={g} buildings={buildings} rooms={rooms} />
                    </div>
                  </details>
                </div>
              </Card>
            );
          })}
          <Card className="p-5">
            <div data-new-group>
              <h2 className="mb-3 font-semibold text-slate-900">{groups.length ? "Add another group" : "Add your first group"}</h2>
              <GroupForm key={groups.length} group={null} buildings={buildings} rooms={rooms} />
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
