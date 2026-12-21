import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { getDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { inventoryScope } from "@/lib/inventory";
import { listItems, storageList, verifiedInventory } from "@/lib/inventory-data";
import { aiConfigured } from "@/lib/nameplate";
import Directory from "./directory";

export const metadata = { title: "Inventory" };

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ storage?: string }> }) {
  const gate = inventoryScope(await requireSession());
  if (!gate) notFound();
  const db = await getDb();
  const s = await verifiedInventory(db, gate);
  if (!s) notFound();
  const places = (await storageList(db, s)).filter(p => p.approved);
  const { storage } = await searchParams;
  if (storage && !places.some(p => p.id === storage)) notFound();
  return <>
    <PageHeader title="Inventory" subtitle="Palm Valley · Facilities" back={{ href: "/assets", label: "Assets" }} />
    <Directory key={storage || "all"} places={places} initial={storage || ""} buildings={s.buildings} reviewer={s.reviewer} items={await listItems(db, s)}
      teach={process.env.STEWARD_TEACH_ENABLED === "true" && aiConfigured()} />
  </>;
}
