"use server";

import { requireSession } from "@/lib/auth";
import { getDb } from "@/db";
import { pilotScope } from "@/lib/assist-pilot";
import { inventoryScope } from "@/lib/inventory";
import { searchRecords } from "@/lib/assist-search";

export async function askFacilities(query: string, path: string) {
  const session = await requireSession();
  const equipment = pilotScope(session);
  const inventory = inventoryScope(session);
  if ((!equipment && !inventory) || typeof query !== "string" || query.length > 100 ||
    typeof path !== "string" || path.length > 100) return [];
  return searchRecords(await getDb(), equipment, inventory, query.trim(), path);
}
