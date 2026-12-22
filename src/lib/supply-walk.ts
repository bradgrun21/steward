import { z } from "zod";
import { categories, cleanInventoryUnit, itemInput, spotKey, stockRows, type Building, type Item } from "./inventory";

export const walkFields = z.object({
  name: z.string(), category: z.enum(categories).nullable(), spot: z.string(), notes: z.string(),
  observed: z.string(), building: z.enum(["north", "south", "west", "edinburg"]).nullable(),
});
export type Extraction = z.infer<typeof walkFields>;
const stock = itemInput.pick({ quantity: true }).extend({
  unit: z.string().max(24).transform(cleanInventoryUnit),
});
export const observation = z.object({
  id: z.uuid(), name: z.string().max(120), category: z.union([z.enum(categories), z.literal("")]),
  buildingId: z.union([z.uuid(), z.literal("")]), storageId: z.uuid().nullable(),
  spot: z.string().max(180), observed: z.string().max(70), notes: z.string().max(490),
  // Explicit stock can use custom units. Older cached walks contain only observed.
  stock: stock.optional(),
});
export type Observation = z.infer<typeof observation>;
export type Spot = Pick<Observation, "buildingId" | "storageId" | "spot">;
export const emptySpot: Spot = { buildingId: "", storageId: null, spot: "" };
export function freshItem(at: Spot): Observation {
  return { id: crypto.randomUUID(), ...at, category: "", name: "", observed: "", notes: "" };
}

export function findBuilding(text: string, buildings: Building[]) {
  const words = [/\b(?:north|building (?:one|1))\b/i, /\b(?:south|building (?:two|2))\b/i,
    /\b(?:west(?: end)?|building (?:three|3))\b/i, /\bedinbu(?:rg|rgh)\b/i];
  const names = ["north", "south", "west", "edinburg"];
  const matches = names.filter((_, i) => words[i].test(text));
  return matches.length === 1 ? buildings.find(b => b.name.toLowerCase().startsWith(matches[0])) : undefined;
}

export function combineDraft(current: Observation, result: Extraction, buildings: Building[]): Observation {
  const building = result.building ? findBuilding(result.building, buildings) : null;
  const buildingId = result.building ? building?.id ?? "" : current.buildingId;
  const moved = buildingId !== current.buildingId;
  const spot = result.spot.trim().slice(0, 180) || (moved ? "" : current.spot);
  const observed = result.observed.trim().slice(0, 70);
  return {
    id: current.id, name: result.name.trim().slice(0, 120), category: result.category ?? "",
    buildingId, storageId: moved || spot !== current.spot ? null : current.storageId,
    spot, notes: result.notes.trim().slice(0, 490), observed,
    stock: observed === current.observed ? current.stock : undefined,
  };
}

const counts = ["zero","one","two","three","four","five","six","seven","eight","nine","ten","eleven","twelve"];

// Never parse the name or identity notes. A package's capacity, per-box count
// or printed size is a product attribute, not the quantity in that closet.
export function observedStock(observed: string) {
  const match = /^(\d{1,6}|[a-z]+)(?:\s+(rolls?|cases?|packs?|boxes|box|bulbs?|cans?|bottles?|bags?|pieces?|units?|pairs?|chairs?|tables?|batteries|battery|cartons?|pails?|buckets?|tubes?|filters?|items?))?$/i.exec(observed.trim().toLowerCase());
  if (match) {
    const quantity = /^\d+$/.test(match[1]) ? Number(match[1]) : counts.indexOf(match[1]);
    if (quantity >= 0) return { quantity, unit: match[2] ?? "" };
  }
  return { quantity: null, unit: "" };
}

/** A quoted count must come from staff. Never accept a model's inferred
 * number from a shelf image, pack label, room number or product capacity. */
export function spokenObservation(raw: string, description: string) {
  const text = raw.trim().slice(0, 70);
  if (!text || !description.trim()) return "";
  const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, " ")
    .replace(/\b[a-z]+\b/g, word => counts.includes(word) ? String(counts.indexOf(word)) : word);
  const note = normalize(description);
  const quote = normalize(text);
  const at = note.indexOf(quote);
  if (at < 0) return "";
  const before = note.slice(0, at);
  const after = note.slice(at + quote.length);
  const label = /[\w-]$|\d[.,/]$|\b(?:shelf|room|building|aisle|bin|about|around|roughly|approximately) $/;
  const size = /^[\w/-]|^[.,]\d|^ (?:ct|count|pack|gal|gallons?|oz|ml|liters?|inch|inches)\b/;
  const perPackage = /^(?: [a-z]+)? (?:per|each|in (?:a|each|every))\b/;
  if (label.test(before) || size.test(after) || perPackage.test(after)) return "";
  return text;
}

export function draftCategory(name: string, category: Extraction["category"]) {
  return /\b(?:(?:trash|garbage|waste|kitchen)(?: can)? (?:bags?|liners?)|can liners?)\b/i.test(name)
    ? "Cleaning" : category;
}

export function stockDetails({observed, notes, stock}: Pick<Observation, "observed" | "notes" | "stock">) {
  const count = stock ?? observedStock(observed);
  const original = count.quantity == null && observed.trim() ? "Observed during scan — " + observed.trim() : "";
  return { ...count, unit: cleanInventoryUnit(count.unit), notes: [original, notes.trim()].filter(Boolean).join("\n") };
}

export function submission(row: Observation) {
  const { id, name, category, buildingId, storageId, spot } = row;
  return { id, name, category, buildingId, storageId, spot, ...stockDetails(row), replaces: null };
}
export function ready(row: Observation) {
  return itemInput.safeParse(submission(row)).success;
}
export function sameItem(a: Spot & { name: string; extraStock?: Spot[] }, b: Observation) {
  const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return key(a.name) === key(b.name) && [a, ...(a.extraStock ?? [])].some(spot => spotKey(spot) === spotKey(b));
}

export type ScanEdits = Partial<z.infer<typeof stock>>;

/** Manual edits win over a delayed model response, including zero and a cleared input. */
export function applyScanEdits(row: Observation, edits: ScanEdits, items: Item[] = []): Observation {
  if (edits.quantity === undefined && edits.unit === undefined) return row;
  const base = stockDetails(row);
  // A photo-only rescan may display the count from a matching spot even
  // though the observation has no count. Choosing a unit keeps that value.
  // An explicit clear, an ambiguous match or a unit conflict stays blank.
  const quantity = edits.quantity !== undefined ? edits.quantity
    : !row.stock && !row.observed ? scanMatch(row, items).target?.quantity ?? null
    : base.quantity;
  const unit = cleanInventoryUnit(edits.unit ?? base.unit);
  const observed = quantity === null ? (base.quantity === null ? row.observed : "")
    : [quantity, unit.trim()].join(" ").trim();
  return { ...row, observed, stock: {quantity, unit} };
}

/** Changing a count is safe only when the product and its exact spot are unambiguous. */
export function scanMatch(row: Observation, items: Item[]) {
  const matches = items.filter(item => sameItem(item, row));
  const item = matches[0];
  if (matches.length !== 1 || item.state !== "approved" || item.restricted) return { matches, target: null };
  const key = spotKey(row);
  const spots = stockRows(item).map((spot, spotIndex) => ({spot, spotIndex})).filter(s => spotKey(s.spot) === key);
  if (spots.length !== 1) return { matches, target: null };
  const {spot, spotIndex} = spots[0];
  const input = stockDetails(row);
  const unit = cleanInventoryUnit(item.unit);
  const mismatch = !!(unit && input.unit && unit.toLowerCase() !== input.unit.toLowerCase());
  const untouched = !row.observed && !row.stock;
  return { matches, target: {
    item, spotIndex, previous: spot.quantity, unit: unit || input.unit, fixedUnit: unit, mismatch,
    quantity: mismatch ? null : untouched ? spot.quantity : input.quantity,
  }};
}

export const walkCache = z.object({
  time: z.number(), rows: z.array(observation).max(30), current: observation.nullable(),
  location: observation.pick({buildingId: true, storageId: true, spot: true})
});

// A short spoken correction should not require an extra AI request. Only
// handle clear counts here. Leave product sizes and compound notes to AI.
export function correctedCount(text:string, original:string) {
  const correction = text.trim().toLowerCase().replace(/[.!?]+$/, "")
    .replace(/^(?:actually|make (?:it|that)|there are|i see|change (?:the )?count to),?\s+/, "");
  const { quantity: n, unit: correctedUnit } = observedStock(correction);
  if (n === null) return null;
  const unit = correctedUnit || observedStock(original).unit;
  if (!unit && !original) return null;
  if (!unit) return String(n);
  if (unit === "battery" || unit === "batteries") return n + (n === 1 ? " battery" : " batteries");
  const singular = unit === "boxes" ? "box" : unit.replace(/s$/,"");
  return n + " " + (n===1 ? singular : singular==="box" ? "boxes" : singular+"s");
}
