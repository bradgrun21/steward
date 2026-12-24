"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { approveOrder, rejectOrder } from "@/lib/approval";
import { requireAdmin } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { dispatchWorkOrder, maybeAutoDispatch } from "@/lib/dispatch";
import { int, str, type ActionState } from "@/lib/form";

const { workOrders, vendors } = schema;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function pending(orgId: string, id: string) {
  const db = await getDb();
  const [wo] = await db
    .select()
    .from(workOrders)
    .where(and(eq(workOrders.id, id), eq(workOrders.orgId, orgId)));
  return wo?.approvalStatus === "pending" ? wo : null;
}

/** Approve the work, set the spending limit, and (optionally) send it to a vendor in the same step. */
export async function approveWorkOrder(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireAdmin();
  const wo = await pending(org.id, id);
  if (!wo) return { error: "This work order isn't waiting for approval." };
  const nte = int(fd, "nte");
  const vendorId = str(fd, "vendorId");
  const db = await getDb();

  let vendor: typeof vendors.$inferSelect | undefined;
  if (vendorId) {
    if (!UUID.test(vendorId)) return { error: "Choose a vendor from the list." };
    [vendor] = await db
      .select()
      .from(vendors)
      .where(and(eq(vendors.id, vendorId), eq(vendors.orgId, org.id), eq(vendors.active, true)));
    if (!vendor) return { error: "That vendor is no longer available." };
  }

  const approved = await approveOrder(org, wo.id, user.id, nte);
  if (!approved) return { error: "Someone else has just answered this one." };

  const base = await baseUrl();
  let message = "Approved.";
  if (vendor) {
    const { emailed, texted } = await dispatchWorkOrder(org, approved, vendor, { nte, userId: user.id, base });
    message = emailed || texted ? `Approved and ${emailed && texted ? "emailed and texted" : emailed ? "emailed" : "texted"} to ${vendor.name}.` : `Approved. Send ${vendor.name} their link.`;
  } else {
    await maybeAutoDispatch({ ...org, defaultNte: nte ?? org.defaultNte }, approved, base);
  }
  revalidatePath("/", "layout");
  return { ok: message };
}

export async function rejectWorkOrder(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireAdmin();
  const wo = await pending(org.id, id);
  if (!wo) return { error: "This work order isn't waiting for approval." };
  const reason = str(fd, "reason", 500);
  if (!(await rejectOrder(org, wo.id, user.id, reason))) return { error: "Someone else has just answered this one." };
  revalidatePath("/", "layout");
  return { ok: "Marked as not approved." };
}
