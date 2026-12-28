import { eventsEnabled } from "@/lib/events-switch";
import { notFound } from "next/navigation";
import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { removeGroup, saveGroup } from "@/app/actions/cleaning";
import { GroupSummary } from "@/components/nested-list";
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
      <div className="st-tree max-h-80 overflow-y-auto">
        {buildings.map((b) => {
          const inside = rooms.filter((r) => r.parentId === b.id);
          const choices = inside.length ? inside : [b];
          return (
            <details key={b.id} className="st-branch" open={buildings.length <= 2 || rooms.length <= 12 || choices.some(r => has(r.id))}>
              <GroupSummary compact icon="buildings" title={b.name} count={choices.length} />
              <div className="st-contents grid sm:grid-cols-2 lg:grid-cols-3">
                {choices.map((r) => (
                  <label key={r.id} className="flex min-h-11 cursor-pointer items-center gap-2 px-3 py-2 text-sm text-slate-800 hover:bg-slate-50">
                    <input type="checkbox" name="room" value={r.id} defaultChecked={has(r.id)} className="size-5 shrink-0 rounded border-slate-300" />
                    <span className="wrap-anywhere">{r.id === b.id ? `${r.name} (the whole area)` : r.name}</span>
                  </label>
                ))}
              </div>
            </details>
          );
        })}
      </div>
      <Submit variant={group ? "secondary" : "primary"}>{group ? "Save" : "Add group"}</Submit>
    </ActionForm>
  );
}

// Named sets of rooms. An event on the calendar that names the group uses every room in it.
export default async function RoomGroupsPage() {
  if (!eventsEnabled) notFound();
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
        grouped
        title="Room groups"
        subtitle="When a calendar event names a group, its rooms go on that day’s cleaning list."
        back={{ href: "/locations", label: "Locations" }}
      />
      {all.length === 0 ? (
        <Empty title="Add your rooms first">
          Groups are made from the rooms under <Link href="/locations" className="font-medium text-brand hover:underline">Locations</Link>.
        </Empty>
      ) : (
        <div className="space-y-6">
          {groups.length > 0 && <div className="st-tree">
            {groups.map((g) => {
              const names = g.roomIds.map(label).filter((n): n is string => !!n).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
              return (
                <details key={g.id} className="st-branch" data-group={g.name}>
                  <GroupSummary icon="list" title={g.name} count={names.length}
                    summary={<span className="line-clamp-2">{names.join(", ") || "Its rooms have been removed."}</span>}
                    action={<span className="text-sm font-semibold text-brand">
                      <span className="sm:hidden">Edit</span><span className="hidden sm:inline">Change name or rooms</span>
                    </span>} />
                  <div className="st-contents space-y-3 p-4">
                    {g.aliases.length > 0 && <p className="text-sm text-slate-600 wrap-anywhere">Also called {g.aliases.join(", ")}</p>}
                    <GroupForm group={g} buildings={buildings} rooms={rooms} />
                    <ActionForm action={removeGroup.bind(null, g.id)} className="border-t border-slate-100 text-right">
                      <Submit variant="link-danger" className="min-h-11" confirm={`Remove the group “${g.name}”? The rooms themselves are kept.`}>Remove</Submit>
                    </ActionForm>
                  </div>
                </details>
              );
            })}
          </div>}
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
