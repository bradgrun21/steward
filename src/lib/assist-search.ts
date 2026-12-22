import { z } from "zod";
import type { DB } from "@/db";
import { linkedEquipment } from "./assist-equipment";
import { supplyMatcher, walkSupplies } from "./walk-find";
import { listItems, storageList, verifiedInventory } from "./inventory-data";
import type { pilotScope } from "./assist-pilot";
import type { inventoryScope } from "./inventory";

export function contextFor(path: string) {
  const [, section, id] = /^\/(assets|locations)\/([^/]+)\/?$/.exec(path) ?? [];
  if (!z.uuid().safeParse(id).success) return undefined;
  return section === "assets" ? { asset: id } : { location: id };
}

function words(text: string) {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

type Match = { title: string; detail: string; source: string; href?: string };

export async function searchRecords(db: DB, equipment: ReturnType<typeof pilotScope>,
  inventory: ReturnType<typeof inventoryScope>, query: string, path: string) {
  const context = contextFor(path);
  const terms = words(query.replace(/^(?:where (?:are|is|can i find|do we keep)|find|show me)(?: the| our)?\s+/i, ""));
  if ((!terms.length && !context) || (path && !context)) return [];
  const matches = (text: string) => {
    const tokens = words(text);
    return terms.every(term => tokens.some(token => token.startsWith(term)));
  };
  const results: Match[] = [];
  const supplies = context?.asset ? null : await verifiedInventory(db, inventory);
  const [storage, items, units] = await Promise.all([
    supplies ? storageList(db, supplies) : [],
    supplies ? listItems(db, supplies) : [],
    equipment ? linkedEquipment(db, equipment, context) : [],
  ]);
  if (supplies) {
    const include = supplyMatcher(query);
    const places = storage.filter(p => p.approved && (!context?.location ||
      p.locationId === context.location || p.buildingId === context.location));
    const localStorageIds = new Set(places.map(p => p.id));
    const used = new Set(items.filter(i => context?.location && i.usedIn.includes(context.location)).map(i => i.id));
    for (const p of places) {
      const building = supplies.buildings.find(b => b.id === p.buildingId)!;
      const detail = [building.campus, building.name, p.room].filter(Boolean).join(" · ");
      if (!query || include(p.name + " " + detail)) {
        results.push({ title: p.name, detail, source: "Storage location", href: "/inventory?storage=" + p.id });
      }
    }
    for (const item of walkSupplies(items, supplies.buildings, storage)) {
      if (context?.location && !used.has(item.id) && item.building.id !== context.location &&
        !(item.storageId && localStorageIds.has(item.storageId))) continue;
      if (!query || include(item.terms)) {
        const detail = [item.building.campus, item.building.name, item.directions, item.quantity || "Not counted"].filter(Boolean).join(" · ");
        results.push({ title: item.name, detail, source: "Inventory", href: "/inventory?item="+item.id });
      }
    }
  }
  for (const item of units) {
    const detail = [item.building, item.location, item.manufacturer, item.model, item.code].filter(Boolean).join(" · ");
    if (matches(item.name + " " + detail)) results.push({ title: item.name, detail, source: "Equipment", href: "/assets/" + item.id });
  }
  return results.slice(0, 11);
}
