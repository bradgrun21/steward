import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { storagePins } from "@/lib/storage-pins";
import { inventoryScope } from "@/lib/inventory";
import { allowedLocations, listItems, storageList, verifiedInventory } from "@/lib/inventory-data";
import { aiConfigured } from "@/lib/nameplate";
import Directory from "./directory";

export const metadata = { title: "Inventory" };

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ storage?: string; mode?: string; at?: string }> }) {
  const session = await requireSession();
  const gate = inventoryScope(session);
  if (!gate) notFound();
  const db = await getDb();
  const s = await verifiedInventory(db, gate);
  if (!s) notFound();
  const [allPlaces, pins, items, locations] = await Promise.all([
    storageList(db, s), storagePins(db, s, session.hidden), listItems(db, s), allowedLocations(db, s),
  ]);
  const places = allPlaces.filter(p => p.approved);
  const { storage, at } = await searchParams;
  if (storage && !places.some(p => p.id === storage)) notFound();
  const selected = places.find(p => p.id === storage);
  const context = at ? locations.find(l => l.id === at) : undefined;
  const building = selected?.buildingId ?? context?.buildingId ?? "";
  return <Directory key={JSON.stringify([storage, at])} at={context?.id} building={building}
    places={places} initial={storage || ""} buildings={s.buildings} reviewer={s.reviewer}
    items={items} locations={locations} pinned={pins.map(p => p.id)}
    teach={process.env.STEWARD_TEACH_ENABLED === "true" && aiConfigured()} />;
}
