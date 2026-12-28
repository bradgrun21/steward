import { Icon } from "@/components/icon";
import { GroupSummary } from "@/components/nested-list";
import { notFound } from "next/navigation";
import { inventoryScope } from "@/lib/inventory";
import { verifiedInventory } from "@/lib/inventory-data";
import { storagePins } from "@/lib/storage-pins";
import { StoragePlan } from "@/components/storage-plan";
import { LayerPlan } from "@/components/layer-plan";
import { allowedLayers, mapData } from "@/lib/map-data";
import { todayIn, isValidDate, addDays } from "@/lib/dates";
import { DAYS_AHEAD } from "@/lib/cleaning";
import Link from "next/link";
import { toggleFocus } from "@/app/actions/focus";
import { addMap, editMap, removeArea, removeMap, removeMarker } from "@/app/actions/maps";
import { ActionForm, Submit } from "@/components/action-form";
import { fileInputClass } from "@/components/documents-card";
import { AreaDraw } from "@/components/area-draw";
import { AreaMap } from "@/components/area-map";
import { MarkerAdd } from "@/components/marker-add";
import { MapLook } from "@/components/map-look";
import { PinMap, PinNumber } from "@/components/pin-map";
import { Card, Empty, Field, PageHeader, Tag, inputClass, secondaryButtonClass } from "@/components/ui";
import { and, eq, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { assetPins, listMarkers, openPins, placedMaps, unpinnedAssets } from "@/lib/maps";
import { locationOptions } from "@/lib/queries";
import { safetyKind } from "@/lib/safety";
import { captureKind, pinCode, summary } from "@/lib/capture";
import { capturePins } from "@/lib/capture-queries";

export const metadata = { title: "Map" };

export default async function MapPage({ searchParams }: { searchParams: Promise<{ vendor?: string; type?: string; day?: string; place?: string }> }) {
  const session = await requireTab("map");
  const { org, hidden } = session;
  const sp = await searchParams;
  const layers = allowedLayers(hidden);
  const layer = layers.find(l=>l===sp.type);
  if (sp.type === "cleaning" && !layer) notFound();
  const labels = {health:"Health",service:"Maintenance",cleaning:"Cleaning"};
  const today = todayIn(org.timezone);
  const min = addDays(today,-1), max = addDays(today,DAYS_AHEAD);
  const day = sp.day && isValidDate(sp.day) && sp.day>=min && sp.day<=max ? sp.day : today;
  const equipment = sp.type === "asset";
  const safety = sp.type === "safety";
  const rooms = sp.type === "rooms";
  const storage = sp.type === "storage";
  const gate = inventoryScope(session);
  const inventory = gate && await verifiedInventory(await getDb(), gate);
  if (storage && !inventory) notFound();
  const [maps, all, markers, places, data, pins] = await Promise.all([
    placedMaps(org.id),
    layer || safety || rooms || storage ? [] : equipment ? assetPins(org.id) : openPins(org.id),
    safety ? listMarkers(org.id) : [],
    storage ? [] : locationOptions(org.id),
    layer ? mapData(session,layer,today,day) : null,
    storage && inventory ? storagePins(await getDb(), inventory, hidden) : [],
  ]);
  const buildings = places.filter((p) => !p.parentId);
  const outlined = rooms
    ? await (await getDb())
        .select({ id: schema.locations.id, mapId: schema.locations.areaMapId, dots: schema.locations.area })
        .from(schema.locations)
        .where(and(eq(schema.locations.orgId, org.id), isNotNull(schema.locations.areaMapId), isNotNull(schema.locations.area)))
    : [];
  const labelOf = (id: string) => places.find((p) => p.id === id)?.label ?? "Room";
  // extinguishers and shutoffs (kept as assets) and roof access (kept on a location) that have been pinned
  const captured = safety ? (await capturePins(org.id)).filter((c) => captureKind(c.kind)) : [];
  const unpinned = equipment ? await unpinnedAssets(org.id) : [];
  const vendors = [...new Map(all.filter((p) => p.vendorId).map((p) => [p.vendorId!, p.vendorName ?? "Vendor"])).entries()].sort((a, b) =>
    a[1].localeCompare(b[1]),
  );
  const shown = all.filter(
    (p) =>
      (equipment || safety || !sp.vendor || (sp.vendor === "none" ? !p.vendorId : p.vendorId === sp.vendor)) &&
      (!sp.type || (sp.type === "waiting" ? p.waiting : p.kind === sp.type)),
  );
  // one run of numbers across every map, so the list underneath reads straight down
  const numbered = maps.flatMap((m) => shown.filter((p) => p.mapId === m.id)).map((p, i) => ({ ...p, n: i + 1, asset: p.kind === "asset" }));
  const filtered = !!(sp.vendor || sp.type);

  return (
    <>
      <PageHeader
        title="Map"
        subtitle={
          layer==="health" ? "Tap a score for costs and open work. A question mark means incomplete records."
          : layer==="service" ? "Each pin shows the next scheduled visit. Tap it for all due dates."
          : layer==="cleaning" ? "Tap an outlined room for events and cleaning tasks."
          : storage ? "Tap a green pin to see the supplies stored there."
          : equipment ? "Tap a unit to open its record."
          : safety
            ? "Shutoffs, panels and safety equipment, marked where they are. Print this page for the on-call binder."
            : rooms
              ? "Rooms and areas shaded where they are. Tap the corners of a room to outline it."
              : "Open work pinned where it is. A pin comes off when your team closes the work order or ticks the item as checked."
        }
      />
      {maps.length === 0 && !storage ? (
        <Empty title="No maps yet">
          Add a picture of the site below: a screenshot from a satellite map, a site plan, or a floor plan. Then pin work orders and visit items on it.
        </Empty>
      ) : (
        <>
          <nav aria-label="What to show" className="no-print mb-4 flex flex-wrap gap-2" data-map-views>
            {[
              { href: "/map", label: "Open work", on: !layer && !equipment && !safety && !rooms && !storage },
              { href: "/map?type=asset", label: `All equipment${equipment ? ` · ${all.length}` : ""}`, on: equipment },
              ...(inventory ? [{ href: "/map?type=storage", label: "Storage", on: storage }] : []),
              ...layers.map(l=>({href:"/map?type="+l,label:labels[l],on:l===layer})),
              { href: "/map?type=safety", label: "Shutoffs and safety", on: safety },
              { href: "/map?type=rooms", label: "Rooms and areas", on: rooms },
            ].map((v) => (
              <Link
                key={v.href}
                href={v.href}
                aria-current={v.on ? "page" : undefined}
                className={`rounded-full border px-3.5 py-1.5 text-sm font-medium ${v.on ? "border-brand bg-emerald-50 text-brand-dark" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}
              >
                {v.label}
              </Link>
            ))}
          </nav>
          {storage && inventory && (
            <StoragePlan maps={maps} pins={pins} buildings={inventory.buildings} selected={sp.place} />
          )}
          {equipment && unpinned.length > 0 && (
            <details className="st-tree st-branch no-print mb-4 text-sm" data-unpinned>
              <GroupSummary icon="flag" title="Equipment missing from the map" count={unpinned.length}
                summary={`${unpinned.length} of ${unpinned.length + all.length} items need a pin`} />
              <p className="st-contents px-4 py-3">Open one and use &ldquo;Where it is&rdquo; to pin it.</p>
              <ul>
                {unpinned.map((a) => (
                  <li key={a.id} className="st-child">
                    <Link href={`/assets/${a.id}`} className="st-leaf font-medium hover:underline">
                      <Icon name="equipment" className="size-4 text-brand" />
                      <span className="min-w-0 flex-1">{a.name}</span>
                      <Icon name="down" className="size-4 -rotate-90 text-slate-500" />
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {layer==="cleaning" && (
            <form className="mb-4 flex flex-wrap items-end gap-3">
              <input type="hidden" name="type" value="cleaning" />
              <Field label="Cleaning day"><input key={day} type="date" required name="day" min={min} max={max} defaultValue={day} className={inputClass}/></Field>
              <button className={secondaryButtonClass}>Show day</button>
              <Link href="/map?type=cleaning" className="py-2 text-sm font-semibold text-brand">Today</Link>
            </form>
          )}
          {!!data?.missing && <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
            {data.missing} {layer==="cleaning"?"on the cleaning list without room outlines.":"active units without pins."}{" "}
            <Link className="underline" href={layer==="cleaning"?"/cleaning?day="+day:"/map?type=asset"}>View list</Link>
          </p>}
          {!layer && !equipment && !safety && !rooms && !storage && (
          <form key={JSON.stringify(sp)} className="no-print mb-4 flex flex-wrap items-end gap-3">
            <Field label="Vendor">
              <select name="vendor" defaultValue={sp.vendor ?? ""} className={inputClass}>
                <option value="">Everyone</option>
                {vendors.map(([id, name]) => (
                  <option key={id} value={id}>{name}</option>
                ))}
                <option value="none">No vendor (our team)</option>
              </select>
            </Field>
            <Field label="Show">
              <select name="type" defaultValue={sp.type ?? ""} className={inputClass}>
                <option value="">Everything open</option>
                <option value="work_order">Work orders</option>
                <option value="focus">Visit items</option>
                <option value="waiting">Reported done, to be checked</option>
              </select>
            </Field>
            <button type="submit" className={secondaryButtonClass}>Filter</button>
            {filtered && (
              <Link href="/map" className="pb-2.5 text-sm font-medium text-brand hover:underline">Clear</Link>
            )}
          </form>
          )}
          {!storage && <div className="space-y-6">
            {maps.map((m, i) => {
              const pins = numbered.filter((p) => p.mapId === m.id);
              const marks = markers.filter((k) => k.mapId === m.id);
              const more = captured.filter((c) => c.mapId === m.id);
              const title = [m.name, m.floor].filter(Boolean).join(" · ");
              const heading = m.building !== (maps[i - 1]?.building ?? null) || i === 0 ? (m.building ?? (maps.some((x) => x.building) ? "Whole site" : null)) : null;
              return (
                <div key={m.id}>
                {heading && <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{heading}</h2>}
                <Card className="p-4">
                  {layer && data ? (
                    <LayerPlan key={layer+day} layer={layer} name={title} src={`/files/${m.image}`}
                      spots={data.spots.filter(s=>s.map===m.id).sort((a,b)=>a.tone-b.tone||a.name.localeCompare(b.name))}/>
                  ) : rooms ? (
                    (() => {
                      const here = outlined.filter((o) => o.mapId === m.id).map((o) => ({ id: o.id, name: labelOf(o.id), dots: o.dots! })).sort((a, b) => a.name.localeCompare(b.name));
                      // a building's floor plan offers that building and its rooms; a whole-site picture offers everything
                      const choices = places.filter((p) => !m.locationId || p.id === m.locationId || p.parentId === m.locationId);
                      const short = (id: string) => places.find((p) => p.id === id)?.name ?? "Room";
                      return (
                        <>
                          <AreaMap src={`/files/${m.image}`} name={title} areas={here.map((a) => ({ ...a, name: m.locationId ? short(a.id) : a.name, href: `/locations/${a.id}` }))} />
                          {here.length === 0 ? (
                            <p className="mt-3 text-sm text-slate-500">No rooms are outlined on this map yet.</p>
                          ) : (
                            <ul className="mt-3 grid gap-x-6 border-t border-slate-100 sm:grid-cols-2" data-areas>
                              {here.map((a) => (
                                <li key={a.id} className="flex items-center justify-between gap-3 border-b border-slate-100 py-2 text-sm">
                                  <Link href={`/locations/${a.id}`} className="font-medium text-slate-900 hover:text-brand hover:underline">{a.name}</Link>
                                  <ActionForm action={removeArea.bind(null, a.id)} className="no-print">
                                    <Submit variant="link-danger" confirm={`Remove the outline of ${a.name}? The room itself is kept.`}>Remove outline</Submit>
                                  </ActionForm>
                                </li>
                              ))}
                            </ul>
                          )}
                          {choices.length === 0 ? (
                            <p className="no-print mt-3 text-sm text-slate-500">
                              Add this building&apos;s rooms under <Link href="/locations" className="font-medium text-brand hover:underline">Buildings</Link> first, then outline them here.
                            </p>
                          ) : (
                            <AreaDraw
                              key={here.length + here.map((a) => a.dots.length).join()}
                              mapId={m.id}
                              image={m.image}
                              name={title}
                              rooms={choices.map((c) => ({ id: c.id, label: c.label, drawn: outlined.some((o) => o.id === c.id) }))}
                              others={here.map((a) => ({ id: a.id, dots: a.dots }))}
                            />
                          )}
                        </>
                      );
                    })()
                  ) : safety ? (
                    <>
                      <PinMap
                        src={`/files/${m.image}`}
                        name={title}
                        pins={[
                          ...marks.map((k, n) => ({ n: n + 1, x: k.x, y: k.y, code: safetyKind(k.kind).code, title: [safetyKind(k.kind).name, k.label].filter(Boolean).join(": ") })),
                          ...more.map((c, n) => ({ n: marks.length + n + 1, x: c.x, y: c.y, code: pinCode(captureKind(c.kind)!, c.details), title: c.title, href: c.href })),
                        ]}
                      />
                      {more.length > 0 && (
                        <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100" data-map-captured>
                          {more.map((c) => (
                            <li key={c.id} className="flex items-start gap-3 py-2.5">
                              <PinNumber n={0} code={pinCode(captureKind(c.kind)!, c.details)} />
                              <div className="min-w-0 flex-1">
                                <Link href={c.href} className="text-sm font-medium text-slate-900 hover:text-brand hover:underline">
                                  {c.title}
                                </Link>
                                <p className="mt-0.5 text-xs text-slate-500">{[captureKind(c.kind)!.name, summary(captureKind(c.kind)!, c.details)].filter(Boolean).join(" · ")}</p>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                      {marks.length === 0 && more.length > 0 ? null : marks.length === 0 ? (
                        <p className="mt-3 text-sm text-slate-500">Nothing is marked on this map yet.</p>
                      ) : (
                        <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
                          {marks.map((k) => (
                            <li key={k.id} className="flex items-start gap-3 py-2.5">
                              <PinNumber n={0} code={safetyKind(k.kind).code} />
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-slate-900">
                                  {safetyKind(k.kind).name}
                                  {k.label && <span className="font-normal text-slate-700">: {k.label}</span>}
                                </p>
                                {k.note && <p className="mt-0.5 text-xs text-slate-500">{k.note}</p>}
                              </div>
                              <ActionForm action={removeMarker.bind(null, k.id)} className="no-print">
                                <Submit variant="link-danger" confirm="Take this off the map?">Remove</Submit>
                              </ActionForm>
                            </li>
                          ))}
                        </ul>
                      )}
                      <MarkerAdd key={marks.length} mapId={m.id} image={m.image} name={title} />
                    </>
                  ) : (
                  <>
                  <PinMap src={`/files/${m.image}`} name={title} pins={pins} />
                  {pins.length === 0 ? (
                    <p className="mt-3 text-sm text-slate-500">{equipment ? "No equipment is pinned on this map yet." : filtered ? "Nothing matches on this map." : "Nothing open is pinned on this map."}</p>
                  ) : (
                    <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
                      {pins.map((p) => (
                        <li key={p.key} className="flex items-start gap-3 py-2.5">
                          <PinNumber n={p.n} waiting={p.waiting} asset={p.asset} label={p.label} icon={p.icon} />
                          <div className="min-w-0 flex-1">
                            <Link href={p.href} className="text-sm font-medium text-slate-900 hover:text-brand hover:underline">
                              {p.title}
                            </Link>
                            <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              {p.parent && <span>{p.parent}</span>}
                              {p.vendorName && <Tag>{p.vendorName}</Tag>}
                              {p.waiting && <span className="font-semibold text-emerald-800">Reported done, to be checked</span>}
                            </p>
                          </div>
                          {equipment && p.assetId && <MapLook compact asset={{ id: p.assetId, category: "", mapLabel: p.label ?? null, mapIcon: p.icon ?? null }} />}
                          {p.focusId ? (
                            <ActionForm action={toggleFocus.bind(null, p.focusId)}>
                              <Submit variant="secondary" className="!px-3 !py-1.5" confirm="Checked and done? It comes off the map and the vendor's list.">
                                Checked
                              </Submit>
                            </ActionForm>
                          ) : (
                            <Link href={p.href} className="shrink-0 text-sm font-medium text-brand hover:underline">Open</Link>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  </>
                  )}
                </Card>
                </div>
              );
            })}
          </div>}
        </>
      )}

      {!storage && <Card className="no-print mt-8 p-5">
        <h2 id="maps" className="font-semibold text-slate-900">Maps</h2>
        <p className="mt-1 text-sm text-slate-500">
          Any picture works. For outdoor work, screenshot the satellite view of the property; for indoor work, add a floor plan for each building and floor.
        </p>
        {maps.length > 0 && (
          <ul className="mt-3 divide-y divide-slate-100 border-y border-slate-100">
            {maps.map((m) => (
              <li key={m.id} className="py-2 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span>
                    {m.name}
                    {(m.building || m.floor) && <span className="text-slate-500"> · {[m.building, m.floor].filter(Boolean).join(", ")}</span>}
                  </span>
                  <ActionForm action={removeMap.bind(null, m.id)}>
                    <Submit variant="link-danger" confirm={`Remove “${m.name}”? Pins on it are removed too; the work itself is kept.`}>Remove</Submit>
                  </ActionForm>
                </div>
                <details className="mt-1">
                  <summary className="cursor-pointer text-sm font-medium text-brand">Name, building and floor</summary>
                  <ActionForm action={editMap.bind(null, m.id)} className="mt-2 grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
                    <Field label="Name">
                      <input name="name" required maxLength={80} defaultValue={m.name} className={inputClass} />
                    </Field>
                    <Field label="Building">
                      <select name="locationId" defaultValue={m.locationId ?? ""} className={inputClass}>
                        <option value="">Whole site</option>
                        {buildings.map((b) => (
                          <option key={b.id} value={b.id}>{b.name}</option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Floor">
                      <input name="floor" maxLength={40} defaultValue={m.floor ?? ""} placeholder="e.g. 1st floor" className={inputClass} />
                    </Field>
                    <Submit variant="secondary">Save</Submit>
                  </ActionForm>
                </details>
              </li>
            ))}
          </ul>
        )}
        <ActionForm key={maps.length} action={addMap} className="mt-3 grid gap-3 sm:grid-cols-2 sm:items-end lg:grid-cols-[1fr_1fr_1fr_1fr_auto]">
          <Field label="Name">
            <input name="name" required maxLength={80} placeholder="e.g. Campus from above" className={inputClass} />
          </Field>
          <Field label="Picture">
            <input name="image" type="file" required accept="image/jpeg,image/png,image/webp" className={fileInputClass} />
          </Field>
          <Field label="Building">
            <select name="locationId" defaultValue="" className={inputClass}>
              <option value="">Whole site</option>
              {buildings.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Floor (optional)">
            <input name="floor" maxLength={40} placeholder="e.g. 1st floor" className={inputClass} />
          </Field>
          <Submit>Add map</Submit>
        </ActionForm>
      </Card>}
    </>
  );
}
