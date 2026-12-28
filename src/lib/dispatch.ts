import { automaticVendorSends } from "@/lib/vendor-switch";
import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization, Vendor, WorkOrder } from "@/db/schema";
import { sendEmail } from "./notify";
import { dispatchSms, sendSms } from "./sms";

const { vendors, workOrders, workOrderEvents, locations } = schema;

/** The top-level location (the site) a location belongs to. */
export async function siteOf(orgId: string, locationId: string | null): Promise<string | null> {
  if (!locationId) return null;
  const db = await getDb();
  const [loc] = await db
    .select()
    .from(locations)
    .where(and(eq(locations.id, locationId), eq(locations.orgId, orgId)));
  return loc ? (loc.parentId ?? loc.id) : null;
}

export type VendorMatch = Vendor & { suggested: boolean };

/** Active vendors, best match first. "Suggested" = right trade and serves the site. */
export async function matchVendors(orgId: string, category: string | null, locationId: string | null): Promise<VendorMatch[]> {
  const db = await getDb();
  const site = await siteOf(orgId, locationId);
  const rows = await db
    .select()
    .from(vendors)
    .where(and(eq(vendors.orgId, orgId), eq(vendors.active, true)));
  return rows
    .map((v) => ({
      ...v,
      suggested:
        category !== null && v.trades.includes(category) && (v.siteIds.length === 0 || (site !== null && v.siteIds.includes(site))),
    }))
    .sort(
      (a, b) =>
        Number(b.suggested) - Number(a.suggested) || Number(b.preferred) - Number(a.preferred) || a.name.localeCompare(b.name),
    );
}

export function vendorLink(base: string, token: string): string {
  return `${base}/v/${token}`;
}

export function vendorMessage(org: Organization, wo: WorkOrder, link: string): { subject: string; text: string } {
  return {
    subject: `Service request from ${org.name}: ${wo.title}`,
    text: [
      `${org.name} has a job for you: ${wo.title}`,
      wo.nte !== null ? `Not to exceed $${wo.nte.toLocaleString("en-US")} without approval.` : null,
      `See the details, accept and schedule here:\n${link}`,
      "No account or password is needed. Please don't forward this link.",
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}

export async function dispatchWorkOrder(
  org: Organization,
  wo: WorkOrder,
  vendor: Vendor,
  opts: { nte: number | null; userId: string | null; base: string; auto?: boolean },
): Promise<{ emailed: boolean; texted: boolean }> {
  const db = await getDb();
  if (!automaticVendorSends && (opts.auto || !opts.userId)) return { emailed: false, texted: false };
  const token = crypto.randomBytes(24).toString("base64url");
  const [updated] = await db
    .update(workOrders)
    .set({
      vendorId: vendor.id,
      vendorToken: token,
      vendorStatus: "sent",
      dispatchedAt: new Date(),
      scheduledFor: null,
      vendorNotes: null,
      invoiceAmount: null,
      nte: opts.nte,
    })
    .where(and(eq(workOrders.id, wo.id), eq(workOrders.orgId, org.id)))
    .returning();
  let emailed = false;
  if (vendor.email) {
    emailed = await sendEmail({ to: vendor.email, ...vendorMessage(org, updated, vendorLink(opts.base, token)) });
  }
  let texted = false;
  if (vendor.smsConsentAt && vendor.phone) {
    const [loc] = updated.locationId ? await db.select({ name: locations.name }).from(locations).where(eq(locations.id, updated.locationId)) : [];
    texted = await sendSms(vendor.phone, dispatchSms(org, loc?.name ?? org.name, opts.base ? vendorLink(opts.base, token) : null), {
      orgId: org.id,
      vendorId: vendor.id,
      workOrderId: wo.id,
      sentById: opts.userId,
    });
  }
  const how = [emailed ? "email" : null, texted ? "text" : null].filter(Boolean).join(" and ");
  await db.insert(workOrderEvents).values({
    orgId: org.id,
    workOrderId: wo.id,
    userId: opts.userId,
    type: "vendor",
    body: `${opts.auto ? "Sent automatically" : "Sent"} to ${vendor.name}${how ? ` by ${how}` : ""}`,
  });
  return { emailed, texted };
}

/** Auto-dispatch: only when switched on and a vendor fits the trade and site. */
export async function maybeAutoDispatch(org: Organization, wo: WorkOrder, base: string) {
  if (!automaticVendorSends || !org.autoDispatch || wo.vendorId || !wo.category) return;
  if (wo.approvalStatus === "pending" || wo.approvalStatus === "rejected") return;
  const [best] = (await matchVendors(org.id, wo.category, wo.locationId)).filter((v) => v.suggested);
  if (!best) return;
  await dispatchWorkOrder(org, wo, best, { nte: org.defaultNte, userId: null, base, auto: true });
}
