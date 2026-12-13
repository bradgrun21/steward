"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { str, type ActionState } from "@/lib/form";
import { geoProblem, parseLatLng, type MapGeo } from "@/lib/geo";
import { parsePin } from "@/lib/maps";
import { savePhotos } from "@/lib/uploads";

const { siteMaps, workOrders, focusItems, assets } = schema;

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
export async function setPin(target: "workOrder" | "focus" | "asset", id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireSession();
  if (!UUID.test(id)) return { error: "Not found." };
  const pin = await parsePin(org.id, fd);
  if (!pin) return { error: "Tap the map first." };
  const db = await getDb();
  const table = target === "workOrder" ? workOrders : target === "asset" ? assets : focusItems;
  const changed = await db
    .update(table)
    .set(pin)
    .where(and(eq(table.id, id), eq(table.orgId, org.id)))
    .returning({ id: table.id });
  if (!changed.length) return { error: "That no longer exists." };
  revalidatePath("/", "layout");
  return { ok: pin.pinMapId ? "Pin saved" : "Pin removed" };
}

/**
 * Ties a map picture to the real world: two spots on the picture and the GPS
 * coordinates of each. After this a phone's location can drop the pin.
 */
export async function calibrateMap(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireSession();
  if (!UUID.test(id)) return { error: "Not found." };
  const db = await getDb();
  if (str(fd, "clear") === "1") {
    await db.update(siteMaps).set({ geo: null }).where(and(eq(siteMaps.id, id), eq(siteMaps.orgId, org.id)));
    revalidatePath("/", "layout");
    return { ok: "GPS turned off for this map" };
  }
  const spot = (k: string) => {
    const x = Number(str(fd, `${k}x`));
    const y = Number(str(fd, `${k}y`));
    const at = parseLatLng(str(fd, `${k}coords`, 80));
    if (str(fd, `${k}x`) === "" || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return "tap";
    if (!at) return "coords";
    return { x, y, ...at };
  };
  const a = spot("a");
  const b = spot("b");
  if (a === "tap" || b === "tap") return { error: "Tap both spots on the picture: one for each location." };
  if (a === "coords" || b === "coords")
    return { error: "Each spot needs its coordinates, like 33.4484, -112.0740. Copy them from a maps app, or stand there and use your location." };
  const geo: MapGeo = { a, b, aspect: Number(str(fd, "aspect")) };
  const problem = geoProblem(geo);
  if (problem) return { error: problem };
  const changed = await db
    .update(siteMaps)
    .set({ geo })
    .where(and(eq(siteMaps.id, id), eq(siteMaps.orgId, org.id)))
    .returning({ id: siteMaps.id });
  if (!changed.length) return { error: "That map no longer exists." };
  revalidatePath("/", "layout");
  return { ok: "GPS is set up for this map" };
}
