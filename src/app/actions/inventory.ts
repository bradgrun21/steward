"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { inventoryScope } from "@/lib/inventory";
import { propose, review, verifiedInventory, suggestPlace, decidePlace } from "@/lib/inventory-data";

async function access() {
  const gate = inventoryScope(await requireSession());
  if (!gate) throw new Error("Inventory unavailable");
  const db = await getDb();
  const scope = await verifiedInventory(db, gate);
  if (!scope) throw new Error("Inventory unavailable");
  return { db, scope };
}

export async function submitItem(input: unknown) {
  const { db, scope } = await access();
  const ok = await propose(db, scope, input);
  if (ok) revalidatePath("/inventory");
  return ok;
}

export async function decideItem(id: string, decision: string) {
  const { db, scope } = await access();
  if (!z.uuid().safeParse(id)) return false;
  const ok = await review(db, scope, id, decision);
  if (ok) {
    revalidatePath("/locations/[id]", "page");
    revalidatePath("/inventory/storage");
  }
  revalidatePath("/inventory");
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
