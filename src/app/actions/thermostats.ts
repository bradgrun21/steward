"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireAdmin, requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { type ActionState, str } from "@/lib/form";
import { disconnect, syncOrg } from "@/lib/honeywell";
import { ownedId } from "@/lib/queries";

const { thermostats, assets } = schema;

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
    .set({ assetId: await ownedId(assets, org.id, str(fd, "assetId")), monitored: fd.get("monitored") === "on" })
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
