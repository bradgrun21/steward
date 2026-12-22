"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { inventoryScope } from "@/lib/inventory";
import { proposeWalk, type WalkResult } from "@/lib/walk-submit";

/** Text-only walks use the original array. Opted-in photos are posted with their row IDs. */
export async function submitWalk(input: unknown): Promise<WalkResult> {
  const scope = inventoryScope(await requireSession());
  if (!scope) return { ok: false, error: "You no longer have access to this inventory." };
  const result = await proposeWalk(await getDb(), scope, input);
  if (result.ok) revalidatePath("/inventory");
  return result;
}
