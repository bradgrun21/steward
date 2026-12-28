import { eventsEnabled } from "@/lib/events-switch";
import {equipment} from "@/lib/reservation-data";
import {schedule} from "@/lib/event-plans";
import {formatDateTime} from "@/lib/dates";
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
  const data = !eventsEnabled || session.hidden.includes("calendar") ? null : await equipment(db,session,await schedule(s.orgId,db),items);
  const bookings=data?.upcoming.map(h=>({
    id:h.plan+"/"+h.key,item:h.booking.item,plan:h.plan,title:h.title,when:formatDateTime(new Date(h.start),session.org.timezone),
    equipment:[h.booking.quantity,h.booking.unit,h.pool?.name??"Check item",h.pool?.origin].filter(Boolean).join(" · "),
    attention:h.attention,status:[h.status,h.transfer?h.pool?.campus+" → "+h.destination:!h.destination?"Check campus":""].filter(Boolean).join(" · ")
  }));
  return <Directory bookings={bookings} key={JSON.stringify([storage, at])} at={context?.id} building={building}
    places={places} initial={storage || ""} buildings={s.buildings} reviewer={s.reviewer}
    items={items} locations={locations} pinned={pins.map(p => p.id)}
    teach={process.env.STEWARD_TEACH_ENABLED === "true" && aiConfigured()} />;
}
