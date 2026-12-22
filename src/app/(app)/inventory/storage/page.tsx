import { notFound } from "next/navigation";
import { StorageDirectory } from "@/components/storage-panel";
import { PageHeader } from "@/components/ui";
import { getDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { inventoryScope } from "@/lib/inventory";
import { allowedLocations, listItems, storageContents, storageList, verifiedInventory } from "@/lib/inventory-data";

export const metadata = { title: "Storage locations" };

export default async function StoragePage({ searchParams }: { searchParams: Promise<{ at?: string }> }) {
  const gate = inventoryScope(await requireSession());
  if (!gate) notFound();
  const db = await getDb();
  const scope = await verifiedInventory(db, gate);
  if (!scope) notFound();
  const [{ at }, locations, items] = await Promise.all([searchParams, allowedLocations(db, scope), listItems(db, scope)]);
  const places = await storageList(db, scope, locations);
  const selected = locations.find(l => l.id === at);
  const rooms = locations.filter(l => l.room).sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
  return <>
    <PageHeader title="Storage locations" back={{ href: "/inventory", label: "Inventory" }}
      subtitle="Find a closet, cabinet or rack and see what’s inside." />
    <StorageDirectory key={selected?.id || "all"} buildings={scope.buildings} rooms={rooms}
      building={selected?.buildingId} room={selected?.room ? selected.id : undefined}
      places={storageContents(places, items)} reviewer={scope.reviewer} />
  </>;
}
