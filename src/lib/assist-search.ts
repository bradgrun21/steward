import { z } from "zod";
import type { DB } from "@/db";
import { pilotEquipment } from "./assist-equipment";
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

export async function searchRecords(db: DB, equipment: ReturnType<typeof pilotScope>,
  inventory: ReturnType<typeof inventoryScope>, query: string, path: string) {
  const context = contextFor(path);
  const terms = words(query.replace(/^(?:where (?:are|is|can i find|do we keep)|find|show me)(?: the| our)?\s+/i, ""));
  if ((!terms.length && !context) || (path && !context)) return [];
  const matches = (text: string) => {
    const tokens = words(text);
    return terms.every(term => tokens.some(token => token.startsWith(term)));
  };
  const results: { title: string; detail: string; source: string }[] = [];
  const scope = context?.asset ? null : await verifiedInventory(db, inventory);
  if (scope) {
    const places = new Map((await storageList(db, scope)).filter(p => p.approved).map(p => [p.id, p]));
    for (const item of await listItems(db, scope)) {
      if (item.state !== "approved") continue;
      const place = item.storageId ? places.get(item.storageId) : null;
      if (item.storageId && !place) continue;
      if (context?.location && item.buildingId !== context.location && place?.locationId !== context.location) continue;
      const building = scope.buildings.find(b => b.id === item.buildingId)!;
      const detail = [building.campus, building.name, place?.label, item.spot].filter(Boolean).join(" · ");
      if (matches([item.name, item.category, detail].join(" "))) {
        results.push({ title: item.name, detail, source: "Approved inventory" });
      }
    }
  }
  if (equipment) {
    for (const item of await pilotEquipment(db, equipment, context)) {
      const detail = [item.building, item.location, item.manufacturer, item.model, item.code].filter(Boolean).join(" · ");
      if (matches(item.name + " " + detail)) results.push({ title: item.name, detail, source: "Equipment" });
    }
  }
  return results.slice(0, 11);
}
