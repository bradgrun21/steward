import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization, WorkOrder } from "@/db/schema";

const { workOrders, workOrderEvents } = schema;

/** Marks waiting work as approved. Returns null when someone else already answered. */
export async function approveOrder(org: Pick<Organization, "id">, id: string, userId: string, nte: number | null): Promise<WorkOrder | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [approved] = await tx
      .update(workOrders)
      .set({ approvalStatus: "approved", approvedById: userId, approvedAt: new Date(), nte })
      .where(and(eq(workOrders.id, id), eq(workOrders.orgId, org.id), eq(workOrders.approvalStatus, "pending")))
      .returning();
    if (!approved) return null;
    await tx.insert(workOrderEvents).values({
      orgId: org.id,
      workOrderId: id,
      userId,
      type: "approval",
      body: `Approved${nte !== null ? ` with a limit of $${nte.toLocaleString("en-US")}` : ""}`,
    });
    return approved;
  });
}

/** Turns waiting work down, which cancels it. Returns null when someone else already answered. */
export async function rejectOrder(org: Pick<Organization, "id">, id: string, userId: string, reason: string): Promise<WorkOrder | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [rejected] = await tx
      .update(workOrders)
      .set({ approvalStatus: "rejected", status: "cancelled" })
      .where(and(eq(workOrders.id, id), eq(workOrders.orgId, org.id), eq(workOrders.approvalStatus, "pending")))
      .returning();
    if (!rejected) return null;
    await tx.insert(workOrderEvents).values({
      orgId: org.id,
      workOrderId: id,
      userId,
      type: "approval",
      body: `Not approved${reason ? `: ${reason}` : ""}`,
    });
    return rejected;
  });
}
