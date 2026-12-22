"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { inventoryScope } from "@/lib/inventory";
import { proposeWalk, type WalkResult } from "@/lib/walk-submit";

export async function submitWalk(rows: unknown): Promise<WalkResult> {
  const scope = inventoryScope(await requireSession());
  if (!scope) return { ok: false, error: "You no longer have access to this inventory." };
  const result = await proposeWalk(await getDb(), scope, rows);
  if (result.ok) revalidatePath("/inventory");
  return result;
}
