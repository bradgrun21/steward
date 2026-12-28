import { eventsEnabled } from "@/lib/events-switch";
import { GroupSummary } from "@/components/nested-list";
import { Icon } from "@/components/icon";
import { StoragePanel } from "@/components/storage-panel";
import { storageMapData } from "@/lib/storage-pins";
import { inventoryScope, stockSummary } from "@/lib/inventory";
import { listItems, storageContents, storageList, verifiedInventory } from "@/lib/inventory-data";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { removeCleanOption, renameCleanOption, saveAliases, saveCleanTasks } from "@/app/actions/cleaning";
import { cleanOptions, roomTasks } from "@/lib/cleaning";
import { ActionForm, Submit } from "@/components/action-form";
import { AreaMap } from "@/components/area-map";
import { Card, Field, PageHeader, Tag, inputClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { isUuid } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { CAPTURE_KINDS, captureKind } from "@/lib/capture";
import { notesAt } from "@/lib/capture-queries";
import { formatDate } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Location" };

const { assets, thermostats, locations, siteMaps, invoiceLines, workOrders, vendors } = schema;

const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default async function LocationPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireTab("locations");
  const { org, hidden, user } = session;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const all = await locationOptions(org.id);
  const here = all.find((l) => l.id === id);
  if (!here) notFound();
  const parent = here.parentId ? all.find((l) => l.id === here.parentId) : null;
  const rooms = all.filter((l) => l.parentId === here.id).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  // a building also shows what's in its rooms
  const ids = [here.id, ...rooms.map((r) => r.id)];
  const db = await getDb();
  const inventory = await verifiedInventory(db, inventoryScope(session));
  const scoped = inventory?.buildings.some(b => b.id === (here.parentId ?? here.id));
  const [places, supplies, storageMap] = inventory && scoped
    ? await Promise.all([storageList(db, inventory), listItems(db, inventory), storageMapData(db, inventory, hidden)]) : [[], [], null];
  const storage = storageContents(places.filter(p => ids.includes(p.locationId)), supplies);
  // A supply can serve this room even when all of its stock lives elsewhere.
  const usedHere = supplies.filter((item) => item.state === "approved" && item.usedIn.includes(here.id));
  const [notes, units, stats] = await Promise.all([
    notesAt(org.id, ids),
    db
      .select()
      .from(assets)
      .where(and(eq(assets.orgId, org.id), eq(assets.status, "active"), inArray(assets.locationId, ids)))
      .orderBy(asc(assets.category), asc(assets.name)),
    db
      .select({ id: thermostats.id, name: thermostats.name, locationId: thermostats.locationId })
      .from(thermostats)
      .where(and(eq(thermostats.orgId, org.id), inArray(thermostats.locationId, ids)))
      .orderBy(asc(thermostats.name)),
  ]);
  // where this is on a map: its own outline, with the rest of the building's rooms faint around it
  const family = parent ? [parent.id, ...all.filter((l) => l.parentId === parent.id).map((l) => l.id)] : ids;
  const drawn = await db
    .select({ id: locations.id, mapId: locations.areaMapId, dots: locations.area, aliases: locations.aliases, cleanTasks: locations.cleanTasks })
    .from(locations)
    .where(and(eq(locations.orgId, org.id), inArray(locations.id, family)));
  const mine = drawn.filter((d) => d.mapId && d.dots && (parent ? d.id === here.id : true));
  const mapIds = [...new Set(mine.map((d) => d.mapId!))];
  const onMaps = mapIds.length ? await db.select().from(siteMaps).where(and(eq(siteMaps.orgId, org.id), inArray(siteMaps.id, mapIds))) : [];
  // invoice lines for work done in this room (or, for a building, in any of its rooms)
  const billed = hidden.includes("invoices")
    ? []
    : (
        await db
          .select({ l: invoiceLines, woId: workOrders.id, number: workOrders.number, date: workOrders.invoiceDate, vendor: vendors.name })
          .from(invoiceLines)
          .innerJoin(workOrders, eq(workOrders.id, invoiceLines.workOrderId))
          .leftJoin(vendors, eq(vendors.id, workOrders.vendorId))
          .where(and(eq(invoiceLines.orgId, org.id), sql`jsonb_array_length(${invoiceLines.roomIds}) > 0`))
          .orderBy(desc(workOrders.invoiceDate), asc(invoiceLines.position))
      )
        .map((r) => {
          const here = r.l.roomIds.filter((x) => ids.includes(x));
          // the line's cost is shared evenly between its rooms
          const share = r.l.amountCents === null ? null : Math.round((r.l.amountCents * here.length) / r.l.roomIds.length);
          return { ...r, here, share };
        })
        .filter((r) => r.here.length > 0);
  const billedTotal = billed.reduce((t, r) => t + (r.share ?? 0), 0);
  const canMap = !hidden.includes("map");
  const options = cleanOptions(org.cleaning);
  const ticked = roomTasks(options, drawn.find((d) => d.id === here.id)?.cleanTasks);
  const roomNeeds = new Map(drawn.map((d) => [d.id, roomTasks(options, d.cleanTasks)]));
  const room = (locationId: string | null) => (locationId && locationId !== here.id ? (rooms.find((r) => r.id === locationId)?.name ?? null) : null);
  const seeAssets = !hidden.includes("assets");

  return (
    <>
      <PageHeader
        title={here.name}
        subtitle={parent ? `A room in ${parent.name}` : rooms.length ? `${rooms.length} room${rooms.length === 1 ? "" : "s"}. What's kept on the rooms shows here too.` : undefined}
        back={parent ? { href: `/locations/${parent.id}`, label: parent.name } : { href: "/locations", label: "Locations" }}
        action={
          <Link href={`/locations/signs?id=${here.id}${rooms.length ? "&rooms=1" : ""}`} data-signs className={secondaryButtonClass}>
            {rooms.length ? "Print signs for these rooms" : "Print this room's sign"}
          </Link>
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          {inventory && scoped && <StoragePanel key={id} locationId={id} mapData={storageMap} places={storage} reviewer={inventory.reviewer} />}
          {inventory && scoped && usedHere.length > 0 && (
            <details className="st-tree st-branch" open>
              <GroupSummary icon="inventory" title="Supplies used here" count={usedHere.length} summary="On hand across your storage locations" />
              <ul className="st-contents">
                {usedHere.map((item) => (
                  <li key={item.id} className="st-child st-leaf !py-1.5">
                    <Link href={`/inventory?item=${item.id}`} prefetch={false}
                      className="flex min-h-11 w-full items-center justify-between gap-3 py-2 text-sm">
                      <span className="min-w-0 break-words font-semibold text-brand underline underline-offset-2">{item.name}</span>
                      <span className="max-w-[45%] shrink-0 break-words text-right tabular-nums text-slate-600">{stockSummary(item)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {CAPTURE_KINDS.filter((k) => k.home === "location").map((kind) => {
            const list = notes.filter((n) => n.kind === kind.id);
            return (
              <section key={kind.id} data-notes={kind.id}>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <h2 className="font-semibold text-slate-900">
                    {kind.plural}
                    {list.length > 0 && <span className="font-normal text-slate-500"> · {list.length}</span>}
                  </h2>
                  <Link href={`/locations/${here.id}/add?kind=${kind.id}`} data-add-note={kind.id} className={`${secondaryButtonClass} !py-1.5 text-sm`}>
                    Add
                  </Link>
                </div>
                {list.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 px-4 py-3 text-sm text-slate-500">
                    {kind.id === "paint" && "Nothing yet. Take a photo of the label on the can and the colour is kept with this room."}
                    {kind.id === "lamp" && "Nothing yet. Take a photo of the print on a lamp or the ballast label so the right one gets reordered."}
                    {kind.id === "roof" && "Nothing yet. Note how to get onto the roof from here, and which key or ladder it takes."}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {list.map((n) => (
                      <Card key={n.id} className="p-4">
                        <div data-note={n.title} className="flex gap-4">
                          {n.photos[0] && (
                            <a href={`/files/${n.photos[0]}`} target="_blank" rel="noreferrer" className="shrink-0">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={`/files/${n.photos[0]}`} alt="" className="h-20 w-20 rounded-lg border border-slate-200 object-cover" />
                            </a>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-3">
                              <p className="font-semibold text-slate-900">
                                {n.title}
                                {room(n.locationId) && <span className="font-normal text-slate-500"> · {room(n.locationId)}</span>}
                              </p>
                              <Link href={`/locations/notes/${n.id}`} className="shrink-0 text-sm font-medium text-brand hover:underline">
                                Edit
                              </Link>
                            </div>
                            <dl className="mt-1 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                              {kind.fields
                                .filter((f) => n.details[f.key])
                                .map((f) => (
                                  <div key={f.key} className={f.long ? "sm:col-span-2" : ""}>
                                    <dt className="inline text-slate-500">{f.label}: </dt>
                                    <dd className="inline whitespace-pre-wrap text-slate-900">{n.details[f.key]}</dd>
                                  </div>
                                ))}
                            </dl>
                            {n.notes && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{n.notes}</p>}
                            {n.photos.length > 1 && (
                              <p className="mt-1 text-xs text-slate-500">
                                {n.photos.slice(1).map((p, i) => (
                                  <a key={p} href={`/files/${p}`} target="_blank" rel="noreferrer" className="mr-3 font-medium text-brand hover:underline">
                                    Photo {i + 2}
                                  </a>
                                ))}
                              </p>
                            )}
                          </div>
                        </div>
                      </Card>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>

        <div className="min-w-0 space-y-6">
          <div data-on-map>
          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">On the map</h2>
            {onMaps.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">
                {parent ? "This room isn't outlined on a map yet." : "Nothing here is outlined on a map yet."}{" "}
                {canMap && (
                  <Link href="/map?type=rooms" className="font-medium text-brand hover:underline">Outline it</Link>
                )}
              </p>
            ) : (
              <div className="mt-3 space-y-4">
                {onMaps.map((m) => (
                  <AreaMap
                    key={m.id}
                    src={`/files/${m.image}`}
                    name={[m.name, m.floor].filter(Boolean).join(" · ")}
                    areas={drawn
                      .filter((d) => d.mapId === m.id && d.dots)
                      .map((d) => ({
                        id: d.id,
                        name: all.find((l) => l.id === d.id)?.name ?? "Room",
                        dots: d.dots!,
                        faint: parent ? d.id !== here.id : false,
                        href: d.id === here.id ? undefined : `/locations/${d.id}`,
                      }))
                      .sort((a, b) => Number(b.faint) - Number(a.faint))}
                  />
                ))}
                {canMap && (
                  <Link href="/map?type=rooms" className="text-sm font-medium text-brand hover:underline">Change the outline</Link>
                )}
              </div>
            )}
          </Card>
          </div>
          {eventsEnabled && !hidden.includes("calendar") && (
            <div data-aliases>
              <Card className="p-5">
                <h2 className="font-semibold text-slate-900">Also called</h2>
                <ActionForm action={saveAliases.bind(null, here.id)} className="mt-2 space-y-2">
                  <Field label="Other names for this on your calendar" hint="Separate with commas, e.g. 1st Grade, Rm 104. Used to work out which rooms each event needs cleaned.">
                    <input name="aliases" maxLength={800} defaultValue={(drawn.find((d) => d.id === here.id)?.aliases ?? []).join(", ")} className={inputClass} />
                  </Field>
                  <Submit variant="secondary" className="!px-3 !py-1.5">Save</Submit>
                </ActionForm>
              </Card>
            </div>
          )}
          {!hidden.includes("calendar") && (
            <details data-clean-tasks className="st-tree st-branch" open={eventsEnabled}>
              <GroupSummary icon="check" title="Cleaning tasks" count={ticked.length} />
              <div className="st-contents p-5">
                <p className="text-sm text-slate-600">
                  Choose the cleaning tasks for this room.
                  {eventsEnabled && " The cleaning vendor sees these under the room on their list."}
                </p>
                <ActionForm action={saveCleanTasks.bind(null, here.id)} className="mt-3 space-y-3">
                  <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                    {options.map((o) => (
                      <label key={o} className="flex items-center gap-2 py-1 text-sm text-slate-800">
                        <input type="checkbox" name="task" value={o} defaultChecked={ticked.includes(o)} className="h-4 w-4 rounded border-slate-300" />
                        {o}
                      </label>
                    ))}
                  </div>
                  <Field label="Add another option" hint="It is added to the list for every room, and ticked here. Separate several with commas.">
                    <input name="more" maxLength={300} placeholder="e.g. Wipe tables" autoComplete="off" className={inputClass} />
                  </Field>
                  <Submit variant="secondary" className="!px-3 !py-1.5">Save</Submit>
                </ActionForm>
                {user.role === "admin" && options.length > 0 && (
                  <details className="mt-3 text-sm" data-clean-options>
                    <summary className="cursor-pointer font-medium text-slate-600">Edit the list of options</summary>
                    <p className="mt-1 text-slate-500">Changes here apply to every room. A renamed option stays ticked where it was.</p>
                    <ul className="mt-2 space-y-2">
                      {options.map((o) => (
                        <li key={o} data-clean-option={o} className="flex flex-wrap items-start gap-2">
                          <ActionForm action={renameCleanOption.bind(null, o)} className="min-w-0 flex-1">
                            <div className="flex gap-2">
                              <input name="name" defaultValue={o} maxLength={40} required aria-label={`Name for ${o}`} className={`${inputClass} !py-1.5`} />
                              <Submit variant="secondary" className="!px-3 !py-1.5">Save</Submit>
                            </div>
                          </ActionForm>
                          <ActionForm action={removeCleanOption.bind(null, o)}>
                            <Submit variant="link-danger" confirm={`Take "${o}" off the list for every room?`} className="!py-1.5">Remove</Submit>
                          </ActionForm>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </details>
          )}
          {rooms.length > 0 && (
            <details className="st-tree st-branch" open>
              <GroupSummary icon="buildings" title="Rooms" count={rooms.length} />
              <ul className="st-contents" data-rooms>
                {rooms.map((r) => (
                  <li key={r.id} className="st-child st-leaf !py-1.5">
                    <Link href={`/locations/${r.id}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm font-medium text-brand hover:underline">
                      <Icon name="home" className="size-4" />
                      <span className="min-w-0 wrap-anywhere">
                        {r.name}
                        {!hidden.includes("calendar") && !!roomNeeds.get(r.id)?.length &&
                          <span className="block text-xs font-normal text-slate-600">{roomNeeds.get(r.id)!.join(", ")}</span>}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {billed.length > 0 && (
            <div data-room-invoices>
              <Card className="p-5">
                <h2 className="font-semibold text-slate-900">
                  Expenses<span className="font-normal text-slate-500"> · {dollars(billedTotal)}</span>
                </h2>
                <ul className="mt-2 divide-y divide-slate-100 text-sm">
                  {billed.slice(0, 30).map((r) => (
                    <li key={r.l.id} className="flex items-start justify-between gap-3 py-2">
                      <span className="min-w-0">
                        <Link href={`/work-orders/${r.woId}`} className="font-medium text-brand hover:underline">{r.l.description}</Link>
                        <span className="block text-xs text-slate-500">
                          {[r.date ? formatDate(r.date) : null, r.vendor, `#${r.number}`, room(r.here.length === 1 ? r.here[0] : null), r.l.roomIds.length > 1 ? `shared between ${r.l.roomIds.length} rooms` : null].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span className="shrink-0 font-medium tabular-nums text-slate-900">{r.share !== null ? dollars(r.share) : ""}</span>
                    </li>
                  ))}
                </ul>
                {billed.length > 30 && <p className="mt-2 text-xs text-slate-500">Showing the latest 30 of {billed.length}.</p>}
              </Card>
            </div>
          )}
          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">
              Equipment here{units.length > 0 && <span className="font-normal text-slate-500"> · {units.length}</span>}
            </h2>
            {units.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">Nothing is set to this location yet.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100 text-sm" data-units>
                {units.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 py-1.5">
                    {seeAssets ? (
                      <Link href={`/assets/${a.id}`} className="min-w-0 truncate font-medium text-slate-900 hover:text-brand hover:underline">
                        {a.name}
                      </Link>
                    ) : (
                      <span className="min-w-0 truncate">{a.name}</span>
                    )}
                    <Tag>{captureKind(a.kind)?.name ?? a.category}</Tag>
                  </li>
                ))}
              </ul>
            )}
            {seeAssets && (
              <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {CAPTURE_KINDS.filter((k) => k.home === "asset").map((k) => (
                  <Link key={k.id} href={`/assets/quick?kind=${k.id}&at=${here.id}`} className="font-medium text-brand hover:underline">
                    Add a {k.name.toLowerCase()}
                  </Link>
                ))}
              </p>
            )}
          </Card>
          {stats.length > 0 && (
            <Card className="p-5">
              <h2 className="font-semibold text-slate-900">Thermostats</h2>
              <ul className="mt-2 space-y-1 text-sm">
                {stats.map((t) => (
                  <li key={t.id}>
                    {hidden.includes("thermostats") ? (
                      t.name
                    ) : (
                      <Link href="/thermostats" className="font-medium text-brand hover:underline">
                        {t.name}
                      </Link>
                    )}
                    {room(t.locationId) && <span className="text-slate-500"> · {room(t.locationId)}</span>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
