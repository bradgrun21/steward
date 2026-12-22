"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { requireSession, requireTab } from "@/lib/auth";
import type { ActionState } from "@/lib/form";
import { saveStoragePin } from "@/lib/storage-pins";
import { inventoryScope } from "@/lib/inventory";
import { archiveItem, saveInventory, verifiedInventory, suggestPlace, decidePlace, setStorageCounts, type StorageCountChange } from "@/lib/inventory-data";

async function access() {
  const gate = inventoryScope(await requireSession());
  if (!gate) throw new Error("Inventory unavailable");
  const db = await getDb();
  const scope = await verifiedInventory(db, gate);
  if (!scope) throw new Error("Inventory unavailable");
  return { db, scope };
}

function refreshInventory() {
  revalidatePath("/locations/[id]", "page");
  revalidatePath("/inventory/storage");
  revalidatePath("/inventory/walk");
  revalidatePath("/inventory");
  revalidatePath("/events","layout");
}

export async function saveItemDetails(data: FormData) {
  const { db, scope } = await access();
  const photo = data.get("photo");
  let input: unknown;
  try { input = JSON.parse(String(data.get("item"))); }
  catch { return { ok: false as const, error: "Check the item fields." }; }
  const result = await saveInventory(db, scope, input,
    photo instanceof File ? photo : undefined, data.get("removePhoto") === "1");
  refreshInventory();
  return result;
}

export async function saveStorageCounts(storageId: string, changes: StorageCountChange[]) {
  const { db, scope } = await access();
  const result = await setStorageCounts(db, scope, storageId, changes);
  refreshInventory();
  return result;
}

export async function archiveInventoryItem(id: string) {
  const { db, scope } = await access();
  const ok = await archiveItem(db, scope, id);
  refreshInventory();
  return ok;
}

export async function storageAction(id: string, action: string, name = "") {
  const { db, scope } = await access();
  const ok = action === "suggest" ? await suggestPlace(db, scope, id, name)
    : await decidePlace(db, scope, id, action);
  revalidatePath("/locations/[id]", "page");
  revalidatePath("/inventory/storage");
  revalidatePath("/inventory/walk");
  revalidatePath("/inventory");
  return ok;
}

export async function pinStoragePlace(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireTab("map");
  const db = await getDb();
  const scope = await verifiedInventory(db, inventoryScope(session));
  if (!scope?.reviewer) return { error: "Only inventory reviewers can change storage pins." };
  const ok = await saveStoragePin(db, scope, session.hidden, id, fd);
  if (!ok) return { error: "Tap the spot on a map for this building, or refresh if the location changed." };
  revalidatePath("/inventory/storage");
  revalidatePath("/inventory");
  revalidatePath("/locations/[id]", "page");
  revalidatePath("/map");
  return { ok: fd.get("pinMapId") ? "Pin saved." : "Pin removed." };
}
