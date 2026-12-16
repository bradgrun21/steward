"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireAdmin, requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { type ActionState, optional, str } from "@/lib/form";
import { disconnect, syncOrg } from "@/lib/honeywell";
import { ownedId } from "@/lib/queries";
import { savePhotos } from "@/lib/uploads";

const { thermostats, assets, locations } = schema;

export async function syncNow(_prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("thermostats");
  try {
    const { count, opened } = await syncOrg(org, await baseUrl());
    revalidatePath("/", "layout");
    return { ok: `Read ${count} thermostat${count === 1 ? "" : "s"}${opened ? `, opened ${opened} work order${opened === 1 ? "" : "s"}` : ""}.` };
  } catch (e) {
    revalidatePath("/thermostats");
    return { error: (e as Error).message };
  }
}

export async function updateThermostat(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("thermostats");
  const db = await getDb();
  const updated = await db
    .update(thermostats)
    .set({
      assetId: await ownedId(assets, org.id, str(fd, "assetId")),
      monitored: fd.get("monitored") === "on",
      // the room is only sent by forms that show it
      ...(fd.has("locationId") ? { locationId: await ownedId(locations, org.id, str(fd, "locationId")) } : {}),
    })
    .where(and(eq(thermostats.id, id), eq(thermostats.orgId, org.id)))
    .returning({ id: thermostats.id });
  if (!updated.length) return { error: "That thermostat is no longer listed." };
  revalidatePath("/thermostats");
  return { ok: "Saved" };
}

export async function disconnectHoneywell(_prev: ActionState): Promise<ActionState> {
  const { org } = await requireAdmin();
  await disconnect(org.id);
  revalidatePath("/thermostats");
  return { ok: "Disconnected" };
}

/** Adds a thermostat by hand, or changes one that was: its label, room, AC unit, photo and notes. */
export async function saveManualThermostat(id: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("thermostats");
  const name = str(fd, "name", 120);
  if (!name) return { error: "Give the thermostat a label, the way it's known in the building." };
  let photo: string | undefined;
  try {
    photo = (await savePhotos(org.id, fd.getAll("photo"), 1))[0];
  } catch (e) {
    return { error: (e as Error).message };
  }
  const values = {
    name,
    locationId: await ownedId(locations, org.id, str(fd, "locationId")),
    assetId: await ownedId(assets, org.id, str(fd, "assetId")),
    notes: optional(fd, "notes", 2000),
    ...(photo ? { photo } : {}),
  };
  const db = await getDb();
  if (id) {
    const updated = await db
      .update(thermostats)
      .set(values)
      .where(and(eq(thermostats.id, id), eq(thermostats.orgId, org.id), eq(thermostats.manual, true)))
      .returning({ id: thermostats.id });
    if (!updated.length) return { error: "That thermostat is no longer listed." };
  } else {
    // nothing reads it, so it never raises an alert
    await db.insert(thermostats).values({ ...values, orgId: org.id, manual: true, monitored: false, externalId: `manual:${crypto.randomUUID()}` });
  }
  revalidatePath("/", "layout");
  return { ok: id ? "Saved" : `Added ${name}.` };
}

export async function removeManualThermostat(id: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("thermostats");
  const db = await getDb();
  await db.delete(thermostats).where(and(eq(thermostats.id, id), eq(thermostats.orgId, org.id), eq(thermostats.manual, true)));
  revalidatePath("/", "layout");
  return { ok: "Removed" };
}
