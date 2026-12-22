import Link from "next/link";
import { notFound } from "next/navigation";
import type { Building } from "@/lib/inventory";
import type { PlacedMap } from "@/lib/maps";
import type { storagePins } from "@/lib/storage-pins";
import { PinMap, PinNumber } from "./pin-map";
import { Card, Empty } from "./ui";

export function StoragePlan({ maps, pins, buildings, selected }: {
  maps: PlacedMap[]; pins: Awaited<ReturnType<typeof storagePins>>; buildings: Building[]; selected?: string;
}) {
  const sites = new Map(buildings.map(b => [b.id, b]));
  const locations = pins.flatMap(p => {
    const building = sites.get(p.buildingId);
    if (!building) return [];
    const context = building.campus + " · " + building.name;
    return [{ ...p, context, x: p.pinX, y: p.pinY, title: context + " · " + p.label,
      storage: true, href: "/inventory?storage=" + p.id }];
  });
  const plans = maps.flatMap(m => {
    const points = locations.filter(p => p.pinMapId === m.id).map((p, i) => ({
      ...p, n: i + 1, label: "S" + (i + 1), name: p.label,
    })).filter(p => !selected || selected === p.id);
    return points.length ? [{ map: m, points }] : [];
  });
  if (selected && !plans.length) notFound();
  return <div className="space-y-4">
    <div className="no-print flex flex-wrap gap-4 text-sm font-semibold text-brand">
      {selected && <Link href="/map?type=storage">Show all pins</Link>}
      <Link href="/inventory/storage">Storage locations</Link>
      <Link href="/map#maps">{maps.length ? "Manage maps" : "Add a floor plan"}</Link>
    </div>
    {!plans.length && <Empty title="No storage pins yet">
      {maps.length ? "An inventory reviewer can pin an approved closet, cabinet or rack in Storage locations."
        : "Add a floor plan, then pin an approved storage location."}
    </Empty>}
    {plans.map(({ map: m, points }) => {
      const title = [m.building, m.name, m.floor].filter(Boolean).join(" · ");
      return <Card key={m.id} className="space-y-3 p-4">
        <h2 className="break-words font-semibold">{selected ? points[0].name : title}</h2>
        <PinMap src={"/files/" + m.image} name={title} pins={points} />
        <ul className="divide-y divide-slate-100 border-t border-slate-100">
          {points.map(p => <li key={p.id} className="flex items-center gap-3 py-3">
            <PinNumber n={p.n} label={p.label} storage />
            <Link href={p.href} className="min-w-0 flex-1 break-words">
              <span className="font-semibold text-brand">{p.name}</span>
              <span className="block text-xs text-slate-600">{p.context}</span>
            </Link>
            <Link href={"/inventory/walk?storage=" + p.id} prefetch={false} className="st-link no-print py-2">Scan here</Link>
          </li>)}
        </ul>
      </Card>;
    })}
  </div>;
}
