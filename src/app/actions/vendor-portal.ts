"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { baseUrl } from "@/lib/base-url";
import { formatSchedule } from "@/lib/dates";
import { int, rateLimited, str, type ActionState } from "@/lib/form";
import { notifyStaff } from "@/lib/notify";
import { savePhotos } from "@/lib/uploads";

const { workOrders, workOrderEvents, vendors } = schema;

// These actions are used by vendors, who have no login. The secret token in
// their link is the only credential, and it is tied to one work order.

async function load(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const db = await getDb();
  const [row] = await db
    .select({ wo: workOrders, vendor: vendors })
    .from(workOrders)
    .innerJoin(vendors, eq(vendors.id, workOrders.vendorId))
    .where(eq(workOrders.vendorToken, token))
    .limit(1);
  if (!row) return null;
  if (row.wo.status === "done" || row.wo.status === "cancelled") return null;
  return row;
}

async function record(wo: typeof workOrders.$inferSelect, body: string, subject: string) {
  const db = await getDb();
  await db.insert(workOrderEvents).values({ orgId: wo.orgId, workOrderId: wo.id, type: "vendor", body });
  await notifyStaff(wo.orgId, wo.assignedToId, `#${wo.number} ${subject}`, `${body}\n\n${await baseUrl()}/work-orders/${wo.id}`);
  revalidatePath(`/v/${wo.vendorToken}`);
}

const CLOSED = { error: "This link is no longer active. Please contact the facilities team." };

export async function vendorAccept(token: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (await rateLimited("vendor", 40, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const row = await load(token);
  if (!row) return CLOSED;
  const date = str(fd, "date");
  const time = str(fd, "time");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Choose the date you'll be on site." };
  if (time && !/^\d{2}:\d{2}$/.test(time)) return { error: "That time isn't valid." };
  const scheduledFor = time ? `${date}T${time}` : date;
  const db = await getDb();
  await db
    .update(workOrders)
    .set({ vendorStatus: "accepted", scheduledFor, status: row.wo.status === "open" ? "in_progress" : row.wo.status })
    .where(eq(workOrders.id, row.wo.id));
  await record(row.wo, `${row.vendor.name} accepted and scheduled ${formatSchedule(scheduledFor)}`, "accepted by vendor");
  return { ok: "Thanks, you're scheduled." };
}

export async function vendorDecline(token: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (await rateLimited("vendor", 40, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const row = await load(token);
  if (!row) return CLOSED;
  const reason = str(fd, "reason", 500);
  const db = await getDb();
  await db.update(workOrders).set({ vendorStatus: "declined", scheduledFor: null }).where(eq(workOrders.id, row.wo.id));
  await record(row.wo, `${row.vendor.name} declined${reason ? `: ${reason}` : ""}`, "declined by vendor");
  return { ok: "Thanks for letting us know." };
}

export async function vendorComplete(token: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (await rateLimited("vendor", 40, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const row = await load(token);
  if (!row) return CLOSED;
  const notes = str(fd, "notes", 4000);
  if (!notes) return { error: "Describe the work you did." };
  const amount = int(fd, "invoiceAmount");
  let photos: string[];
  try {
    photos = await savePhotos(row.wo.orgId, fd.getAll("photos"), 6);
  } catch (e) {
    return { error: (e as Error).message };
  }
  const db = await getDb();
  await db
    .update(workOrders)
    .set({
      vendorStatus: "completed",
      vendorNotes: notes,
      invoiceAmount: amount,
      photos: [...row.wo.photos, ...photos],
    })
    .where(eq(workOrders.id, row.wo.id));
  const over = amount !== null && row.wo.nte !== null && amount > row.wo.nte;
  await record(
    row.wo,
    `${row.vendor.name} reported the work complete${amount !== null ? ` and billed $${amount.toLocaleString("en-US")}` : ""}${
      over ? ` (over the $${row.wo.nte!.toLocaleString("en-US")} limit)` : ""
    }: ${notes}`,
    "completed by vendor, ready for review",
  );
  return { ok: "Thank you. The facilities team will review and close the job." };
}
