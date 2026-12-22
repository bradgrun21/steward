import { z } from "zod";

export const categories = ["Lighting", "Cleaning", "Paint", "Furniture", "Tables", "Chairs", "Audio", "Batteries", "Tools"] as const;
export const MAX_COUNT = 999999;
// Earlier clients allowed a second number in the unit field, e.g. "6 6".
// Show the known count without guessing what it measured.
export function cleanInventoryUnit(unit?: string | null): string {
  const text = unit?.trim() ?? "";
  return /\p{L}/u.test(text) ? text : "";
}
export const unitError = "Enter a word like boxes or rolls, or leave Counted in blank.";
export const countingUnit = z.string().trim().max(24).refine(unit => !unit || !!cleanInventoryUnit(unit), unitError);

export const purchaseLink = z.string().trim().max(2048).refine(raw => {
  if (!/^https?:\/\//i.test(raw) || /[\s\\]/.test(raw)) return false;
  try {
    const url = new URL(raw);
    return !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}, "Enter a product link starting with https://");

export const storageInput = z.object({
  buildingId: z.uuid(),
  storageId: z.uuid().nullable().default(null),
  spot: z.string().trim().min(1).max(180),
  quantity: z.number().int().min(0).max(MAX_COUNT).nullable().default(null),
});
export const itemInput = storageInput.extend({
  name: z.string().trim().min(1).max(120),
  category: z.enum(categories),
  notes: z.string().trim().max(600),
  unit: countingUnit.default(""),
  purchaseUrls: z.array(purchaseLink).max(8).default([]),
  replaces: z.uuid().nullable(),
});
export const detailsInput = itemInput.extend({
  extraStock: z.array(storageInput).max(49).default([]),
  usedIn: z.array(z.uuid()).max(500).default([]),
  revision: z.number().int().nonnegative().default(0),
});
export type Stock = z.infer<typeof storageInput>;
export type Item = Omit<z.infer<typeof detailsInput>, "category"> & {
  id: string; state: string; category: string; hasPhoto: boolean; restricted: boolean;
};

export function stockRows(item: Stock & { extraStock: Stock[] }): Stock[] {
  const { buildingId, storageId, spot, quantity } = item;
  return [{ buildingId, storageId, spot, quantity }, ...item.extraStock];
}

export function countLabel(quantity: number | null, unit: string) {
  return quantity === null ? "Not counted" : [quantity.toLocaleString("en-US"), cleanInventoryUnit(unit)].filter(Boolean).join(" ");
}

export function stockSummary(item: Stock & { extraStock: Stock[]; unit: string }) {
  const rows = stockRows(item);
  const known = rows.filter(row => row.quantity !== null);
  if (!known.length) return "Not counted";
  const total = known.reduce((sum, row) => sum + (row.quantity ?? 0), 0);
  return countLabel(total, item.unit) + (known.length < rows.length ? " counted" : "");
}

export function spotKey(row: Pick<Stock, "buildingId" | "storageId" | "spot">) {
  return [row.buildingId, row.storageId || "", row.spot.trim().replace(/\s+/g," ").toLowerCase()].join("|");
}
export type Building = { id: string; campus: string; name: string };

const sites = [
  ["STEWARD_MISSION_NORTH_ID", "Mission Campus", "North Building (Building 1)"],
  ["STEWARD_MISSION_SOUTH_ID", "Mission Campus", "South Building (Building 2)"],
  ["STEWARD_MISSION_WEST_ID", "Mission Campus", "West End (Building 3)"],
  ["STEWARD_EDINBURG_ID", "Edinburg Campus", "Edinburg"],
];
type Session = Parameters<typeof import("./assist-pilot").pilotScope>[0];
export function inventoryScope(s: Session, env: Record<string, string | undefined> = process.env) {
  const listed = (ids?: string) => ids?.split(",").map(id => id.trim()).includes(s.user.id) === true;
  if (env.STEWARD_INVENTORY_ENABLED !== "true" || s.home || !s.user.active ||
    s.org.id !== env.STEWARD_ASSIST_ORG_ID || s.user.orgId !== s.org.id ||
    !listed(env.STEWARD_ASSIST_USER_IDS) || s.hidden.includes("assets") || s.hidden.includes("locations")) return null;
  const buildings: Building[] = [];
  for (const [key, campus, name] of sites) {
    const id = env[key]?.trim().toLowerCase();
    if (!id) continue;
    if (!z.uuid().safeParse(id).success || buildings.some(b => b.id === id)) return null;
    buildings.push({ id, campus, name });
  }
  return buildings.length ? { buildings, orgId: s.org.id, userId: s.user.id,
    reviewer: listed(env.STEWARD_INVENTORY_REVIEWER_IDS) } : null;
}
