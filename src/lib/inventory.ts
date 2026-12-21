import { z } from "zod";

export const categories = ["Lighting", "Cleaning", "Paint", "Furniture", "Tables", "Chairs", "Audio", "Batteries", "Tools"] as const;
export const itemInput = z.object({
  name: z.string().trim().min(1).max(120),
  storageId: z.uuid().nullable().default(null),
  spot: z.string().trim().min(1).max(180),
  category: z.enum(categories),
  notes: z.string().trim().max(600),
  buildingId: z.uuid(),
  replaces: z.uuid().nullable(),
});
export type Item = Omit<z.infer<typeof itemInput>, "category"> & { id: string; state: string; category: string };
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
