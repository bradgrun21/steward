import crypto from "node:crypto";
import { and, asc, desc, eq, gt, ne } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { JobTech, Organization, Vendor, WorkOrder } from "@/db/schema";
import { formatSchedule } from "./dates";
import { LEGAL } from "./legal";
import { sendEmail } from "./notify";
import { sendSmsDetailed } from "./sms";
import { FOOTER, senderName, templateText } from "./sms-templates";

const { jobTechs, workOrders, vendors, organizations, assets, focusItems, locations } = schema;

export const MAX_TECHS = 5;
// a technician's photo replies go to their job for this long after they were listed
const REPLY_DAYS = 21;

export function techLink(base: string, token: string): string {
  return `${base}/t/${token}`;
}

export function newTechToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export async function techsFor(workOrderId: string): Promise<JobTech[]> {
  const db = await getDb();
  return db.select().from(jobTechs).where(eq(jobTechs.workOrderId, workOrderId)).orderBy(asc(jobTechs.createdAt));
}

/** Everything a technician's link may show, looked up by its secret token. */
export async function loadTechJob(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const db = await getDb();
  const [row] = await db
    .select({ tech: jobTechs, wo: workOrders, org: organizations, vendor: vendors, asset: assets })
    .from(jobTechs)
    .innerJoin(workOrders, eq(workOrders.id, jobTechs.workOrderId))
    .innerJoin(organizations, eq(organizations.id, jobTechs.orgId))
    .leftJoin(vendors, eq(vendors.id, jobTechs.vendorId))
    .leftJoin(assets, eq(assets.id, workOrders.assetId))
    .where(eq(jobTechs.token, token))
    .limit(1);
  if (!row || row.wo.status === "cancelled") return null;
  // a job handed to a different vendor is no longer this technician's
  if (row.tech.vendorId && row.wo.vendorId !== row.tech.vendorId) return null;
  const focus = await db.select().from(focusItems).where(eq(focusItems.workOrderId, row.wo.id)).orderBy(asc(focusItems.createdAt));
  return { ...row, focus };
}

/** The job this number was most recently listed on, so a photo they text back lands on it. */
export async function techByPhone(digits: string): Promise<{ tech: JobTech; wo: WorkOrder } | null> {
  const db = await getDb();
  const since = new Date(Date.now() - REPLY_DAYS * 24 * 60 * 60 * 1000);
  const [row] = await db
    .select({ tech: jobTechs, wo: workOrders })
    .from(jobTechs)
    .innerJoin(workOrders, eq(workOrders.id, jobTechs.workOrderId))
    .where(and(eq(jobTechs.phone, digits), gt(jobTechs.createdAt, since), ne(workOrders.status, "cancelled")))
    .orderBy(desc(jobTechs.createdAt))
    .limit(1);
  return row ?? null;
}

/** Sends the technician the job and asks for pictures when it's done. Says how each went. */
export async function shareWithTech(org: Organization, wo: WorkOrder, vendor: Vendor, tech: JobTech, base: string) {
  const link = techLink(base, tech.token);
  const db = await getDb();
  const [loc] = wo.locationId ? await db.select({ name: locations.name }).from(locations).where(eq(locations.id, wo.locationId)) : [];
  const place = loc?.name ?? org.name;
  const when = wo.scheduledFor ? formatSchedule(wo.scheduledFor) : null;
  let texted: boolean | null = null;
  let emailed: boolean | null = null;
  let reason: string | null = null;
  if (tech.phone) {
    const body = `${senderName(org, LEGAL.brand)}: ${templateText(org, "technician", { vendor: vendor.name, number: String(wo.number), place, when, link })} ${FOOTER}`;
    const r = await sendSmsDetailed(tech.phone, body, { orgId: org.id, workOrderId: wo.id });
    texted = r.ok;
    reason = r.reason;
  }
  if (tech.email) {
    emailed = await sendEmail({
      to: tech.email,
      subject: `Job details from ${vendor.name}: ${wo.title}`,
      text: [
        `${vendor.name} listed you for a job at ${org.name}: ${wo.title}`,
        place ? `Where: ${place}` : null,
        when ? `When: ${when}` : null,
        `The details, photos and what to look at:\n${link}`,
        "When the work is done, please add pictures of it using the same link.",
      ]
        .filter(Boolean)
        .join("\n\n"),
    });
  }
  return { texted, emailed, reason };
}
