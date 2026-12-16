"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { isValidDate } from "@/lib/dates";
import { int, oneOf, optional, str, type ActionState } from "@/lib/form";
import { parsePin } from "@/lib/maps";
import { ownedId } from "@/lib/queries";
import { newAssetCode } from "@/lib/asset-code";
import { captureKind, cleanDetails } from "@/lib/capture";
import { typicalLife } from "@/lib/typical-life";
import { readPhoto, savePhotos, uploadedPhotos } from "@/lib/uploads";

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
  const pin = await parsePin(org.id, fd);
  const db = await getDb();
  // an extinguisher or shutoff keeps its own few details
  const [had] = id ? await db.select({ kind: assets.kind, photos: assets.photos }).from(assets).where(and(eq(assets.id, id), eq(assets.orgId, org.id))) : [];
  const kind = captureKind(had?.kind);
  // more photos: kept from before, scanned along with the first, or added on the edit form
  let extra: string[];
  try {
    extra = await savePhotos(org.id, fd.getAll("extraPhotos"), 6);
  } catch (e) {
    return { error: (e as Error).message };
  }
  const kept = fd.getAll("keepPhoto").map(String).filter((p) => had?.photos.includes(p));
  const photos = [...new Set([...(fd.has("photosShown") ? kept : (had?.photos ?? [])), ...(await uploadedPhotos(org.id, fd)), ...extra])].filter((p) => p !== photo).slice(0, 8);
  const values = {
    name,
    photos,
    ...(kind ? { details: cleanDetails(kind, Object.fromEntries(kind.fields.map((f) => [f.key, fd.get(`d_${f.key}`)]))) } : {}),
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
    ...(pin ?? {}),
  };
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

/** Gives every unit with no expected life a typical figure for its kind. Units that already have one are left alone. */
export async function fillTypicalLife(_prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("assets", "capital");
  const db = await getDb();
  const blank = await db.select().from(assets).where(and(eq(assets.orgId, org.id), eq(assets.status, "active"), isNull(assets.expectedLifeYears), isNull(assets.kind)));
  let filled = 0;
  for (const a of blank) {
    const guess = typicalLife(a);
    if (!guess) continue;
    await db.update(assets).set({ expectedLifeYears: guess.years }).where(eq(assets.id, a.id));
    filled++;
  }
  revalidatePath("/capital");
  revalidatePath("/assets");
  return { ok: filled ? `Filled in ${filled} unit${filled === 1 ? "" : "s"}. Check any that look off.` : "Nothing to fill in." };
}

/** Changes just the name, straight from the Assets list. */
export async function renameAsset(id: string, name: string): Promise<{ ok: true; name: string } | { error: string }> {
  const { org } = await requireTab("assets");
  const clean = name.trim().replace(/\s+/g, " ").slice(0, 200);
  if (!clean) return { error: "Give it a name." };
  if (!/^[0-9a-f-]{36}$/.test(id)) return { error: "Not found." };
  const db = await getDb();
  const changed = await db.update(assets).set({ name: clean }).where(and(eq(assets.id, id), eq(assets.orgId, org.id))).returning({ id: assets.id });
  if (!changed.length) return { error: "That asset no longer exists." };
  revalidatePath("/", "layout");
  return { ok: true, name: clean };
}
