import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";

const { workOrders, vendors, organizations, assets, focusItems } = schema;

/** Everything a vendor's link is allowed to show, looked up by its secret token. */
export async function loadVendorJob(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const db = await getDb();
  const [row] = await db
    .select({ wo: workOrders, vendor: vendors, org: organizations, asset: assets })
    .from(workOrders)
    .innerJoin(vendors, eq(vendors.id, workOrders.vendorId))
    .innerJoin(organizations, eq(organizations.id, workOrders.orgId))
    .leftJoin(assets, eq(assets.id, workOrders.assetId))
    .where(eq(workOrders.vendorToken, token))
    .limit(1);
  if (!row) return null;
  const focus = await db
    .select()
    .from(focusItems)
    .where(eq(focusItems.workOrderId, row.wo.id))
    .orderBy(asc(focusItems.createdAt));
  return { ...row, focus };
}
