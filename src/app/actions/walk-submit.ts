"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { inventoryScope } from "@/lib/inventory";
import { setScannedCount, verifiedInventory } from "@/lib/inventory-data";
import { saveWalk, type WalkResult } from "@/lib/walk-submit";

/** Text-only walks use the original array. Opted-in photos are posted with their row IDs. */
export async function submitWalk(input: unknown): Promise<WalkResult> {
  const scope = inventoryScope(await requireSession());
  if (!scope) return { ok: false, error: "You no longer have access to this inventory." };
  const result = await saveWalk(await getDb(), scope, input);
  refreshSupplies();
  return result;
}

function refreshSupplies() {
  revalidatePath("/inventory");
  revalidatePath("/inventory/walk");
  revalidatePath("/inventory/storage");
  revalidatePath("/locations/[id]", "page");
}

export async function saveScannedCount(input: unknown) {
  const db = await getDb();
  const scope = await verifiedInventory(db, inventoryScope(await requireSession()));
  if (!scope) return { ok: false as const, error: "Inventory access changed. Please sign in again." };
  const result = await setScannedCount(db, scope, input);
  refreshSupplies();
  return result;
}
