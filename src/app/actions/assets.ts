"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { isValidDate } from "@/lib/dates";
import { int, oneOf, optional, str, type ActionState } from "@/lib/form";
import { parsePin } from "@/lib/maps";
import { ownedId } from "@/lib/queries";
import { newAssetCode } from "@/lib/asset-code";
import { readPhoto, savePhotos } from "@/lib/uploads";

const { assets, locations } = schema;

export async function saveAsset(id: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("assets");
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
  // a photo already uploaded by the nameplate scan
  const scanPhoto = str(fd, "scanPhoto", 60);
  if (!photo && scanPhoto && (await readPhoto(org.id, scanPhoto))) photo = scanPhoto;
  const lat = Number(str(fd, "lat"));
  const lng = Number(str(fd, "lng"));
  const hasGps = str(fd, "lat") !== "" && str(fd, "lng") !== "" && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const pin = await parsePin(org.id, fd);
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
    purchaseCost: int(fd, "purchaseCost"),
    status: oneOf(fd, "status", ["active", "retired"] as const, "active"),
    notes: optional(fd, "notes"),
    ...(photo ? { photo } : {}),
    ...(hasGps ? { lat, lng } : {}),
    ...(pin ?? {}),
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
  redirect(str(fd, "next") === "scan" ? `/assets/scan?saved=${assetId}` : `/assets/${assetId}`);
}
