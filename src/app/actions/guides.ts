"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { inventoryScope } from "@/lib/inventory";
import { verifiedInventory } from "@/lib/inventory-data";
import { proposeGuide, publishPreview, reviewGuide } from "@/lib/guide-data";
import { targetRef } from "@/lib/guides";

async function access() {
  const session = await requireSession();
  const db = await getDb();
  const scope = await verifiedInventory(db, inventoryScope(session));
  if (!scope) throw new Error("Guides unavailable");
  return { db, scope };
}

function refreshGuides() {
  revalidatePath("/guides");
  revalidatePath("/locations/[id]", "page");
  revalidatePath("/assets/[id]", "page");
}

export async function submitGuide(target: unknown, draft: unknown, replaces: string | null) {
  const { db, scope } = await access();
  const ref = targetRef.safeParse(target);
  if (!ref.success || !z.uuid().nullable().safeParse(replaces).success) return false;
  const ok = await proposeGuide(db, scope, ref.data, draft, replaces);
  if (ok) refreshGuides();
  return ok;
}

export async function decideGuide(id: string, decision: "approved" | "rejected" | "archived") {
  const { db, scope } = await access();
  if (!scope.reviewer || !z.uuid().safeParse(id).success ||
      !["approved", "rejected", "archived"].includes(decision)) return false;
  const ok = await reviewGuide(db, scope, id, decision);
  if (ok) refreshGuides();
  return ok;
}

export async function approvePreview(target: unknown, draft: unknown, replaces: string | null) {
  const { db, scope } = await access();
  const ref = targetRef.safeParse(target);
  if (!scope.reviewer || !ref.success || !z.uuid().nullable().safeParse(replaces).success) return null;
  const id = await publishPreview(db, scope, ref.data, draft, replaces);
  if (id) refreshGuides();
  return id;
}
