"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { isValidDate } from "@/lib/dates";
import { int, oneOf, optional, str, type ActionState } from "@/lib/form";
import { ownedId } from "@/lib/queries";
import { newAssetCode } from "@/lib/asset-code";
import { savePhotos } from "@/lib/uploads";

const { assets, locations } = schema;

export async function saveAsset(id: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireSession();
  const name = str(fd, "name", 200);
  if (!name) return { error: "Give the asset a name." };
  const installDate = str(fd, "installDate");
  const warrantyExpires = str(fd, "warrantyExpires");
  if ((installDate && !isValidDate(installDate)) || (warrantyExpires && !isValidDate(warrantyExpires)))
    return { error: "One of the dates isn't valid." };

  let photo: string | undefined;
  try {
    photo = (await savePhotos(org.id, fd.getAll("photo"), 1))[0];
  } catch (e) {
    return { error: (e as Error).message };
  }
  const values = {
    name,
    category: str(fd, "category", 60) || "Other",
    locationId: await ownedId(locations, org.id, str(fd, "locationId")),
    manufacturer: optional(fd, "manufacturer", 120),
    model: optional(fd, "model", 120),
    serialNumber: optional(fd, "serialNumber", 120),
    installDate: installDate || null,
    warrantyExpires: warrantyExpires || null,
    expectedLifeYears: int(fd, "expectedLifeYears"),
    replacementCost: int(fd, "replacementCost"),
    status: oneOf(fd, "status", ["active", "retired"] as const, "active"),
    notes: optional(fd, "notes"),
    ...(photo ? { photo } : {}),
  };
  const db = await getDb();
  let assetId = id;
  if (id) {
    const updated = await db
      .update(assets)
      .set(values)
      .where(and(eq(assets.id, id), eq(assets.orgId, org.id)))
      .returning({ id: assets.id });
    if (!updated.length) return { error: "That asset no longer exists." };
  } else {
    const [row] = await db
      .insert(assets)
      .values({ ...values, orgId: org.id, code: await newAssetCode() })
      .returning({ id: assets.id });
    assetId = row.id;
  }
  revalidatePath("/", "layout");
  redirect(`/assets/${assetId}`);
}
