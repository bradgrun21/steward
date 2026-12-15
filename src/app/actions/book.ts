"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { bookKind, cleanDetails, monthsAfter } from "@/lib/book";
import { isValidDate, todayIn } from "@/lib/dates";
import { optional, rateLimited, str, type ActionState } from "@/lib/form";
import { parsePin } from "@/lib/maps";
import { aiConfigured } from "@/lib/nameplate";
import { ownedId } from "@/lib/queries";
import { readTag } from "@/lib/tag-reader";
import { readPhoto, savePhotos } from "@/lib/uploads";

const { bookItems, locations } = schema;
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
  const { org } = await requireTab("assets");
  const kind = bookKind(str(fd, "kind", 40));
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
  return {
    photo,
    message: null,
    title: (r.title ?? "").slice(0, 200),
    details: cleanDetails(kind, Object.fromEntries(r.answers.map((a) => [a.key, a.value]))),
    lastDate: kind.dated ? lastDate : "",
    // when the label gives no due date, it's the usual interval after the last one
    dueDate: kind.dated ? dueDate || (lastDate ? monthsAfter(lastDate, kind.dated.months) : "") : "",
    unsure: r.unsure.slice(0, 8),
  };
}

export async function saveBookItem(id: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireTab("assets");
  const kind = bookKind(str(fd, "kind", 40));
  if (!kind) return { error: "Choose what this is." };
  const title = str(fd, "title", 200);
  if (!title) return { error: `Fill in “${kind.titleLabel}” so it can be told apart from the others.` };
  const lastDate = kind.dated ? str(fd, "lastDate") : "";
  let dueDate = kind.dated ? str(fd, "dueDate") : "";
  if ((lastDate && !isValidDate(lastDate)) || (dueDate && !isValidDate(dueDate))) return { error: "One of the dates isn't valid." };
  if (kind.dated && lastDate && !dueDate) dueDate = monthsAfter(lastDate, kind.dated.months);
  const db = await getDb();
  const [had] = id && UUID.test(id) ? await db.select().from(bookItems).where(and(eq(bookItems.id, id), eq(bookItems.orgId, org.id))) : [];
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
  const photos = [...new Set([...keep, ...(PHOTO.test(read) && (await readPhoto(org.id, read)) ? [read] : []), ...added])].slice(0, 6);

  const pin = kind.pin ? await parsePin(org.id, fd) : null;
  const values = {
    kind: kind.id,
    title,
    locationId: await ownedId(locations, org.id, str(fd, "locationId")),
    details: cleanDetails(kind, Object.fromEntries(kind.fields.map((f) => [f.key, fd.get(`d_${f.key}`)]))),
    lastDate: lastDate || null,
    dueDate: dueDate || null,
    notes: optional(fd, "notes", 3000),
    photos,
    ...(pin ?? {}),
  };
  let itemId = had?.id;
  if (had) await db.update(bookItems).set(values).where(eq(bookItems.id, had.id));
  else {
    const [row] = await db
      .insert(bookItems)
      .values({ ...values, orgId: org.id, createdById: user.id })
      .returning({ id: bookItems.id });
    itemId = row.id;
  }
  revalidatePath("/", "layout");
  if (str(fd, "next") === "another") redirect(`/book/new?kind=${kind.id}${values.locationId ? `&at=${values.locationId}` : ""}&saved=${itemId}`);
  redirect(`/book/${itemId}`);
}

/** Records that a dated entry was inspected today, and moves its due date on. */
export async function markInspected(id: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("assets");
  if (!UUID.test(id)) return { error: "That entry is no longer there." };
  const db = await getDb();
  const [item] = await db.select().from(bookItems).where(and(eq(bookItems.id, id), eq(bookItems.orgId, org.id)));
  const kind = bookKind(item?.kind);
  if (!item || !kind?.dated) return { error: "That entry is no longer there." };
  const today = todayIn(org.timezone);
  await db.update(bookItems).set({ lastDate: today, dueDate: monthsAfter(today, kind.dated.months) }).where(eq(bookItems.id, item.id));
  revalidatePath("/", "layout");
  return { ok: "Marked as done today." };
}

export async function deleteBookItem(id: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("assets");
  if (!UUID.test(id)) return { error: "That entry is no longer there." };
  const db = await getDb();
  await db.delete(bookItems).where(and(eq(bookItems.id, id), eq(bookItems.orgId, org.id)));
  revalidatePath("/", "layout");
  redirect("/book");
}
