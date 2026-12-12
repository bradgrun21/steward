"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { INTERVAL_UNITS } from "@/lib/constants";
import { isValidDate } from "@/lib/dates";
import { int, oneOf, optional, str, type ActionState } from "@/lib/form";
import { ownedId } from "@/lib/queries";

const { pmTasks, assets, locations, users } = schema;

export async function saveTask(id: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireSession();
  const title = str(fd, "title", 200);
  if (!title) return { error: "Give the task a title." };
  const intervalValue = int(fd, "intervalValue");
  if (!intervalValue || intervalValue > 1000) return { error: "Enter how often the task repeats." };
  const nextDueDate = str(fd, "nextDueDate");
  if (!isValidDate(nextDueDate)) return { error: "Enter the next due date." };

  const assetId = await ownedId(assets, org.id, str(fd, "assetId"));
  let locationId = await ownedId(locations, org.id, str(fd, "locationId"));
  const db = await getDb();
  if (assetId && !locationId) {
    const [a] = await db.select({ locationId: assets.locationId }).from(assets).where(eq(assets.id, assetId));
    locationId = a?.locationId ?? null;
  }
  const values = {
    title,
    instructions: optional(fd, "instructions"),
    assetId,
    locationId,
    assignedToId: await ownedId(users, org.id, str(fd, "assignedToId")),
    category: optional(fd, "category", 60),
    intervalValue,
    intervalUnit: oneOf(fd, "intervalUnit", INTERVAL_UNITS, "month"),
    nextDueDate,
    leadDays: Math.min(int(fd, "leadDays") ?? 7, 365),
    active: fd.get("active") !== "off",
  };
  if (id) {
    const updated = await db
      .update(pmTasks)
      .set(values)
      .where(and(eq(pmTasks.id, id), eq(pmTasks.orgId, org.id)))
      .returning({ id: pmTasks.id });
    if (!updated.length) return { error: "That task no longer exists." };
  } else {
    await db.insert(pmTasks).values({ ...values, orgId: org.id });
  }
  revalidatePath("/", "layout");
  redirect("/maintenance");
}

export async function deleteTask(id: string) {
  const { org } = await requireSession();
  const db = await getDb();
  await db.delete(pmTasks).where(and(eq(pmTasks.id, id), eq(pmTasks.orgId, org.id)));
  revalidatePath("/", "layout");
  redirect("/maintenance");
}
