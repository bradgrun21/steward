import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { getDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { inventoryScope } from "@/lib/inventory";
import { allowedLocations, listItems, storageList, verifiedInventory } from "@/lib/inventory-data";
import { aiConfigured } from "@/lib/nameplate";
import Directory from "./directory";

export const metadata = { title: "Inventory" };

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ storage?: string; mode?: string; at?: string }> }) {
  const gate = inventoryScope(await requireSession());
  if (!gate) notFound();
  const db = await getDb();
  const s = await verifiedInventory(db, gate);
  if (!s) notFound();
  const places = (await storageList(db, s)).filter(p => p.approved);
  const { storage, mode, at } = await searchParams;
  if (storage && !places.some(p => p.id === storage)) notFound();
  const selected = places.find(p => p.id === storage);
  const context = at ? (await allowedLocations(db, s)).find(l => l.id === at) : undefined;
  const building = selected?.buildingId ?? context?.buildingId ?? "";
  const adding = mode === "teach";
  return <>
    <PageHeader title="Inventory" subtitle="Palm Valley · Facilities" back={{ href: "/assets", label: "Assets" }} />
    <Directory key={JSON.stringify([storage, mode, at])} reviewing={mode === "review"} at={context?.id} adding={adding} building={building} places={places} initial={storage || ""} buildings={s.buildings} reviewer={s.reviewer} items={await listItems(db, s)}
      teach={process.env.STEWARD_TEACH_ENABLED === "true" && aiConfigured()} />
  </>;
}
