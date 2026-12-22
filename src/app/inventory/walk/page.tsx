import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { inventoryScope } from "@/lib/inventory";
import { allowedLocations, listItems, storageList, verifiedInventory } from "@/lib/inventory-data";
import { aiConfigured } from "@/lib/nameplate";
import SupplyWalk from "./supply-walk";
import "../../(app)/nested-list.css";
import "./walk.css";

export const metadata = { title: "Supply walk", robots: { index: false, follow: false } };

export default async function WalkPage({searchParams}: {searchParams: Promise<{at?:string; storage?:string}>}) {
  const session = await requireSession();
  const gate = inventoryScope(session);
  if (!gate) notFound();
  const db = await getDb();
  const scope = await verifiedInventory(db, gate);
  if (!scope) notFound();
  const { at, storage } = await searchParams;
  const [items, allPlaces, locations] = await Promise.all([listItems(db, scope), storageList(db, scope), allowedLocations(db, scope)]);
  const places = allPlaces.filter(p => p.approved);
  const saved = places.find(p => p.id === storage);
  const room = locations.find(r => r.id === at);
  const initial = { buildingId: saved?.buildingId ?? room?.buildingId ?? "", storageId: saved?.id ?? null,
    spot: saved ? saved.name : room?.room ?? "" };
  return <SupplyWalk key={scope.orgId + scope.userId} initial={initial}
    scope={session.org.id + ":" + session.user.id}
    cacheKey={"walk-v1-" + scope.orgId + "-" + scope.userId}
    orgName={session.org.name} buildings={scope.buildings} places={places} items={items}
    ai={process.env.STEWARD_TEACH_ENABLED === "true" && aiConfigured()} />;
}
