import { z } from "zod";
import type { DB } from "@/db";
import { pilotEquipment } from "./assist-equipment";
import { guideTargets, listGuides } from "./guide-data";
import { guideMatches, searchGuides, type TargetRef } from "./guides";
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

async function matchingGuides(db: DB, scope: NonNullable<ReturnType<typeof inventoryScope>>,
  query: string, context: ReturnType<typeof contextFor>): Promise<Match[]> {
  const selected: TargetRef | null = context?.asset ? { type: "asset", id: context.asset } :
    context?.location ? { type: "location", id: context.location } : null;
  const targets = await guideTargets(db, scope);
  const records = await listGuides(db, scope, selected ? targets.filter(t => guideMatches(t, selected)) : targets);
  return searchGuides(records, query).map(({ id, draft, target }) => ({
    source: draft.kind === "procedure" ? "Approved procedure" : "Approved troubleshooting guide",
    title: draft.title,
    detail: [target.name, target.context].filter(Boolean).join(" · "),
    href: "/guides?guide=" + id,
  }));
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
  const results: Match[] = [];
  const scope = await verifiedInventory(db, inventory);
  const supplies = context?.asset ? null : scope;
  const [guides, storage, items, units] = await Promise.all([
    scope ? matchingGuides(db, scope, query, context) : [],
    supplies ? storageList(db, supplies) : [],
    supplies ? listItems(db, supplies) : [],
    equipment ? pilotEquipment(db, equipment, context) : [],
  ]);
  if (supplies) {
    const places = new Map(storage.filter(p => p.approved).map(p => [p.id, p]));
    for (const item of items) {
      if (item.state !== "approved") continue;
      const place = item.storageId ? places.get(item.storageId) : null;
      if (item.storageId && !place) continue;
      if (context?.location && item.buildingId !== context.location && place?.locationId !== context.location) continue;
      const building = supplies.buildings.find(b => b.id === item.buildingId)!;
      const detail = [building.campus, building.name, place?.label, item.spot].filter(Boolean).join(" · ");
      if (matches([item.name, item.category, detail].join(" "))) {
        results.push({ title: item.name, detail, source: "Approved inventory" });
      }
    }
  }
  for (const item of units) {
    const detail = [item.building, item.location, item.manufacturer, item.model, item.code].filter(Boolean).join(" · ");
    if (matches(item.name + " " + detail)) results.push({ title: item.name, detail, source: "Equipment" });
  }
  // Keep room for supplies and equipment when a building has many guides.
  return [...guides.slice(0, 3), ...results, ...guides.slice(3)].slice(0, 11);
}
