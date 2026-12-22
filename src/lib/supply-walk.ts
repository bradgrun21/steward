import { z } from "zod";
import { categories, itemInput, type Building } from "./inventory";

export const walkFields = z.object({
  name: z.string(), category: z.enum(categories).nullable(), spot: z.string(), notes: z.string(),
  observed: z.string(), building: z.enum(["north", "south", "west", "edinburg"]).nullable(),
});
export type Extraction = z.infer<typeof walkFields>;
export const observation = z.object({
  id: z.uuid(), name: z.string().max(120), category: z.union([z.enum(categories), z.literal("")]),
  buildingId: z.union([z.uuid(), z.literal("")]), storageId: z.uuid().nullable(),
  spot: z.string().max(180), observed: z.string().max(70), notes: z.string().max(490),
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
  return {
    id: current.id, name: result.name.trim().slice(0, 120), category: result.category ?? "",
    buildingId, storageId: moved || spot !== current.spot ? null : current.storageId,
    spot, notes: result.notes.trim().slice(0, 490), observed: result.observed.trim().slice(0, 70),
  };
}

export function submission(row: Observation) {
  const notes = [row.observed.trim() && "Reported count: " + row.observed.trim(), row.notes.trim()].filter(Boolean).join("\n");
  const { id, name, category, buildingId, storageId, spot } = row;
  return { id, name, category, buildingId, storageId, spot, notes, replaces: null };
}
export function ready(row: Observation) {
  return itemInput.safeParse(submission(row)).success;
}
export function sameItem(a: Pick<Observation, "name" | "buildingId" | "storageId" | "spot">, b: Observation) {
  const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return a.buildingId === b.buildingId && a.storageId === b.storageId && key(a.name) === key(b.name)
    && key(a.spot) === key(b.spot);
}
export const walkCache = z.object({
  time: z.number(), rows: z.array(observation).max(30), current: observation.nullable(),
  location: observation.pick({buildingId: true, storageId: true, spot: true})
});

// A short spoken correction should not require an extra AI request. Only
// handle clear counts here. Leave product sizes and compound notes to AI.
const counts = ["zero","one","two","three","four","five","six","seven","eight","nine","ten","eleven","twelve"];
export function correctedCount(text:string, original:string) {
  const match = /^(?:actually |make (?:it|that) |there are |i see |change (?:the )?count to )?(\d{1,4}|[a-z]+)(?: (rolls?|cases?|packs?|boxes|box|bulbs?|cans?|bottles?|bags?|pieces?|units?|pairs?|chairs?|tables?))?$/i.exec(text.trim().toLowerCase().replace(/[,!?.]/g,""));
  if (!match) return null;
  const n = /^\d+$/.test(match[1]) ? Number(match[1]) : counts.indexOf(match[1]);
  if (n < 0) return null;
  const unit = match[2] || /\b(rolls?|cases?|packs?|boxes|box|bulbs?|cans?|bottles?|bags?|pieces?|units?|pairs?|chairs?|tables?)\b/i.exec(original)?.[1]?.toLowerCase();
  if (!unit && !original) return null;
  if (!unit) return String(n);
  const singular = unit === "boxes" ? "box" : unit.replace(/s$/,"");
  return n + " " + (n===1 ? singular : singular==="box" ? "boxes" : singular+"s");
}
