"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { str, type ActionState } from "@/lib/form";
import { parsePin } from "@/lib/maps";
import { savePhotos } from "@/lib/uploads";

const { siteMaps, workOrders, focusItems } = schema;

const UUID = /^[0-9a-f-]{36}$/;

export async function addMap(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireSession();
  const name = str(fd, "name", 80);
  if (!name) return { error: "Give the map a name, like “Campus from above”." };
  let saved: string[];
  try {
    saved = await savePhotos(org.id, [fd.get("image")].filter((f) => f !== null), 1);
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!saved.length) return { error: "Choose a picture of the site." };
  const db = await getDb();
  await db.insert(siteMaps).values({ orgId: org.id, name, image: saved[0] });
  revalidatePath("/", "layout");
  return { ok: "Map added" };
}

export async function removeMap(id: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireSession();
  if (!UUID.test(id)) return { error: "Not found." };
  const db = await getDb();
  await db.delete(siteMaps).where(and(eq(siteMaps.id, id), eq(siteMaps.orgId, org.id)));
  revalidatePath("/", "layout");
  return undefined;
}

/** Sets, moves or removes the pin on a work order or a focus item. */
export async function setPin(target: "workOrder" | "focus", id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireSession();
  if (!UUID.test(id)) return { error: "Not found." };
  const pin = await parsePin(org.id, fd);
  if (!pin) return { error: "Tap the map first." };
  const db = await getDb();
  const table = target === "workOrder" ? workOrders : focusItems;
  const changed = await db
    .update(table)
    .set(pin)
    .where(and(eq(table.id, id), eq(table.orgId, org.id)))
    .returning({ id: table.id });
  if (!changed.length) return { error: "That no longer exists." };
  revalidatePath("/", "layout");
  return { ok: pin.pinMapId ? "Pin saved" : "Pin removed" };
}
