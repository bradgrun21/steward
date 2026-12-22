import type { Building, Item } from "./inventory";
import type { StoragePlace } from "./inventory-data";

export type Supply = {
  id: string;
  name: string;
  building: Building;
  directions: string;
  terms: string[];
};

const aliases: Record<string, string> = {
  big: "jumbo", large: "jumbo", oversized: "jumbo",
  garbage: "trash", rubbish: "trash", gal: "gallon",
  batteries: "battery", bulbs: "bulb", bags: "bag", liners: "liner",
  rolls: "roll", chairs: "chair", tables: "table", lights: "light",
  edinburgh: "edinburg", shelves: "shelf",
};

function terms(text: string) {
  const normalized = text.toLowerCase()
    .replace(/\b(?:toilet tissue|bath(?:room)? tissue|tp)\b/g, "toilet paper")
    .replace(/\b(?:trash|garbage|can|rubbish) (?:can )?(?:bags?|liners?)\b/g, "trash liner bag")
    .replace(/\b(?:double a|a a)\b/g, "aa")
    .replace(/\b(?:triple a|aa a)\b/g, "aaa");
  return (normalized.match(/[\p{L}\p{N}]+/gu) ?? []).map(term => Object.hasOwn(aliases, term) ? aliases[term] : term);
}

// Build only from the server's authorized data. A stale storage link must not
// lead a staff member to a different building or an unapproved location.
export function walkSupplies(items: Item[], buildings: Building[], places: StoragePlace[]): Supply[] {
  const sites = new Map(buildings.map(b => [b.id, b]));
  const storage = new Map(places.filter(p => p.approved).map(p => [p.id, p]));
  return items.flatMap(item => {
    const building = sites.get(item.buildingId);
    const place = item.storageId ? storage.get(item.storageId) : undefined;
    if (item.state !== "approved" || !building || (item.storageId && place?.buildingId !== building.id)) return [];
    const directions = [place?.label, place?.name === item.spot ? "" : item.spot].filter(Boolean).join(" · ");
    const text = [item.name, item.category, building.campus, building.name, directions].join(" ");
    return [{ id: item.id, name: item.name, building, directions, terms: terms(text) }];
  });
}

export function supplyMatcher(input: string) {
  const query = input.trim()
    .replace(/^(?:hey )?steward[, ]+/i, "")
    .replace(/^(?:where(?:['’]s| is| are| can (?:i|we) (?:find|get)| do (?:we|you) (?:keep|store))|find(?: me)?|show me|i need)\s+/i, "")
    .replace(/\b(the|our|some|any|in|at|on|please)\b/gi, " ");
  const words = terms(query);
  // Never expand part identifiers like AA to AAA or shelf numbers 1 to 10.
  return (value: string | string[]) => {
    const tokens = typeof value === "string" ? terms(value) : value;
    return words.length > 0 && words.every(w => tokens.some(t => t === w || (/^[a-z]{4,}$/.test(w) && t.startsWith(w))));
  };
}

export function findSupplies(supplies: Supply[], input: string) {
  const matches = supplyMatcher(input);
  return supplies.filter(s => matches(s.terms));
}

export function directionsFor(s: Supply) {
  return [s.name, s.building.campus, s.building.name, s.directions.replaceAll(" · ", ", ")].join(". ");
}
