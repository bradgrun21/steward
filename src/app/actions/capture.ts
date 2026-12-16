"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { newAssetCode } from "@/lib/asset-code";
import { requireTab } from "@/lib/auth";
import { assetCategory, captureKind, cleanDetails, monthsAfter, vendorNamed } from "@/lib/capture";
import { COMPLIANCE_TEMPLATES } from "@/lib/compliance-templates";
import { isValidDate, todayIn } from "@/lib/dates";
import { optional, rateLimited, str, type ActionState } from "@/lib/form";
import { parsePin } from "@/lib/maps";
import { aiConfigured } from "@/lib/nameplate";
import { ownedId } from "@/lib/queries";
import { readTag } from "@/lib/tag-reader";
import { readPhoto, savePhotos, uploadedPhotos } from "@/lib/uploads";

const { locationNotes, locations, assets, pmTasks, vendors } = schema;
const UUID = /^[0-9a-f-]{36}$/;
const PHOTO = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;

export type TagRead =
  | { error: string }
  | {
      photo: string;
      /** set when the details could not be filled in automatically */
      message: string | null;
      title: string;
      details: Record<string, string>;
      lastDate: string;
      dueDate: string;
      unsure: string[];
    };

/** Keeps the photo of a label and, when AI is set up, reads the details off it. */
export async function readLabel(fd: FormData): Promise<TagRead> {
  const { org } = await requireTab("assets", "locations", "maintenance", "compliance");
  const kind = captureKind(str(fd, "kind", 40));
  if (!kind) return { error: "Choose what this is first." };
  if (await rateLimited("scan", 120, 60 * 60 * 1000)) return { error: "That's a lot of photos in one hour. Try again shortly." };
  let saved: string[];
  try {
    saved = await savePhotos(org.id, [fd.get("photo")].filter((f) => f !== null), 1);
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!saved.length) return { error: "Take the photo first." };
  const photo = saved[0];
  const blank = { photo, title: "", details: {}, lastDate: "", dueDate: "", unsure: [] };
  if (!kind.reads) return { ...blank, message: null };
  if (!aiConfigured()) return { ...blank, message: "Automatic reading isn't set up yet, so type the details in from the photo." };
  const file = await readPhoto(org.id, photo);
  if (!file) return { error: "The photo didn't save. Try again." };
  const today = todayIn(org.timezone);
  const result = await readTag(kind, file.data, file.mime as "image/jpeg" | "image/png" | "image/webp", today);
  if (!result.ok) return { ...blank, message: result.reason };
  const r = result.reading;
  if (!r.readable) return { ...blank, message: "Nothing could be read in that photo. Retake it closer and straight on, or type the details in." };
  const lastDate = r.lastDate && isValidDate(r.lastDate) && r.lastDate <= today ? r.lastDate : "";
  const dueDate = r.dueDate && isValidDate(r.dueDate) ? r.dueDate : "";
  const answers: Record<string, string> = Object.fromEntries(r.answers.map((a) => [a.key, a.value]));
  // an extinguisher keeps the date punched on its tag with its other details
  if (lastDate && kind.fields.some((f) => f.key === "lastInspected")) answers.lastInspected = lastDate;
  return {
    photo,
    message: null,
    title: (r.title ?? "").slice(0, 200),
    details: cleanDetails(kind, answers),
    lastDate,
    // when the label gives no due date, it's the usual interval after the last one
    dueDate: dueDate || (lastDate && kind.dated ? monthsAfter(lastDate, kind.dated.months) : ""),
    unsure: r.unsure.slice(0, 8),
  };
}

function answersFrom(kindId: string, fd: FormData): Record<string, string> {
  const kind = captureKind(kindId)!;
  return cleanDetails(kind, Object.fromEntries(kind.fields.map((f) => [f.key, fd.get(`d_${f.key}`)])));
}

/** Paint, lamps and roof access: a note kept on a room or building. */
export async function saveLocationNote(id: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireTab("locations", "assets");
  const kind = captureKind(str(fd, "kind", 40));
  if (!kind || kind.home !== "location") return { error: "Choose what this is." };
  const title = str(fd, "title", 200);
  if (!title) return { error: `Fill in “${kind.titleLabel}” so it can be told apart from the others.` };
  const locationId = await ownedId(locations, org.id, str(fd, "locationId"));
  if (!locationId) return { error: "Choose the room or building this belongs to." };
  const db = await getDb();
  const [had] = id && UUID.test(id) ? await db.select().from(locationNotes).where(and(eq(locationNotes.id, id), eq(locationNotes.orgId, org.id))) : [];
  if (id && !had) return { error: "That entry is no longer there." };

  // photos: the ones kept from before, the one already uploaded to be read, and any new ones
  const keep = fd.getAll("keepPhoto").map(String).filter((p) => had?.photos.includes(p));
  const read = str(fd, "readPhoto", 60);
  let added: string[];
  try {
    added = await savePhotos(org.id, fd.getAll("photos"), 4);
  } catch (e) {
    return { error: (e as Error).message };
  }
  const photos = [...new Set([...keep, ...(PHOTO.test(read) && (await readPhoto(org.id, read)) ? [read] : []), ...(await uploadedPhotos(org.id, fd)), ...added])].slice(0, 8);
  const pin = kind.pin ? await parsePin(org.id, fd) : null;
  const values = { kind: kind.id, title, locationId, details: answersFrom(kind.id, fd), notes: optional(fd, "notes", 3000), photos, ...(pin ?? {}) };
  if (had) await db.update(locationNotes).set(values).where(eq(locationNotes.id, had.id));
  else await db.insert(locationNotes).values({ ...values, orgId: org.id, createdById: user.id });
  revalidatePath("/", "layout");
  if (str(fd, "next") === "another") redirect(`/locations/${locationId}/add?kind=${kind.id}&saved=1`);
  redirect(`/locations/${locationId}`);
}

export async function deleteLocationNote(id: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("locations", "assets");
  if (!UUID.test(id)) return { error: "That entry is no longer there." };
  const db = await getDb();
  const gone = await db.delete(locationNotes).where(and(eq(locationNotes.id, id), eq(locationNotes.orgId, org.id))).returning({ locationId: locationNotes.locationId });
  revalidatePath("/", "layout");
  redirect(gone[0] ? `/locations/${gone[0].locationId}` : "/locations");
}

const YEARLY = COMPLIANCE_TEMPLATES.find((t) => t.key === "extinguisher-annual")!;

/** Extinguishers and shutoffs: added as an asset from a photo, with that kind's few details. */
export async function saveQuickAsset(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("assets");
  const kind = captureKind(str(fd, "kind", 40));
  if (!kind || kind.home !== "asset") return { error: "Choose what this is." };
  const name = str(fd, "title", 200);
  if (!name) return { error: "Give it a name so it can be told apart from the others." };
  const details = answersFrom(kind.id, fd);
  const read = str(fd, "readPhoto", 60);
  let photo: string | undefined;
  try {
    photo = (await savePhotos(org.id, fd.getAll("photos"), 1))[0];
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!photo && PHOTO.test(read) && (await readPhoto(org.id, read))) photo = read;
  const pin = await parsePin(org.id, fd);
  const locationId = await ownedId(locations, org.id, str(fd, "locationId"));
  const db = await getDb();
  const [row] = await db
    .insert(assets)
    .values({
      orgId: org.id,
      code: await newAssetCode(),
      name,
      kind: kind.id,
      details,
      category: assetCategory(kind, details),
      locationId,
      notes: optional(fd, "notes", 3000),
      ...(photo ? { photo } : {}),
      photos: (await uploadedPhotos(org.id, fd)).filter((p) => p !== photo),
      ...(pin ?? {}),
    })
    .returning({ id: assets.id });

  // one yearly service covers every extinguisher, so it is set up once and shared
  if (kind.id === "extinguisher" && fd.get("yearly") === "on") {
    const [has] = await db.select({ id: pmTasks.id }).from(pmTasks).where(and(eq(pmTasks.orgId, org.id), eq(pmTasks.title, YEARLY.title))).limit(1);
    if (!has) {
      const today = todayIn(org.timezone);
      const due = details.lastInspected ? monthsAfter(details.lastInspected, 12) : monthsAfter(today, 1);
      const company = vendorNamed(details.servicedBy, await db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.orgId, org.id)));
      await db.insert(pmTasks).values({
        orgId: org.id,
        vendorId: company?.id ?? null,
        title: YEARLY.title,
        instructions: YEARLY.instructions,
        authority: YEARLY.authority,
        category: YEARLY.category,
        compliance: true,
        requiresDocument: YEARLY.requiresDocument,
        intervalValue: YEARLY.intervalValue,
        intervalUnit: YEARLY.intervalUnit,
        leadDays: YEARLY.leadDays,
        nextDueDate: due < today ? today : due,
      });
    }
  }
  revalidatePath("/", "layout");
  if (str(fd, "next") === "another") redirect(`/assets/quick?kind=${kind.id}${locationId ? `&at=${locationId}` : ""}&saved=${row.id}`);
  redirect(`/assets/${row.id}`);
}
