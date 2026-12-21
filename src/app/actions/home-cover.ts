"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import type { ActionState } from "@/lib/form";
import { savePhotos } from "@/lib/uploads";

export async function updateCover(_: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireAdmin();
  let coverPhoto: string | null = null;
  if (fd.get("cover") !== "hide") {
    try {
      [coverPhoto] = await savePhotos(org.id, fd.getAll("photo"), 1);
    } catch {
      return { error: "Choose a JPEG, PNG or WebP photo under 10 MB." };
    }
    if (!coverPhoto) return { error: "Choose a cover photo first." };
  }
  const db = await getDb();
  await db.update(schema.organizations).set({ coverPhoto }).where(eq(schema.organizations.id, org.id));
  revalidatePath("/", "layout");
  return { ok: "Workspace photo updated." };
}
