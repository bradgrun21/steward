import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization, WorkOrder } from "@/db/schema";
import { LEGAL } from "./legal";
import { FOOTER, senderName, templateText } from "./sms-templates";
import { sendSmsDetailed, smsConfigured, toE164 } from "./sms";

const { users } = schema;

// Telling the person who reported a problem that it's fixed. Only people who
// texted the problem in, or ticked "text me updates" on the request page.

export type Reporter = { phone: string; name: string | null; userId: string | null };

export async function reporterToText(wo: WorkOrder): Promise<Reporter | null> {
  if (!smsConfigured()) return null;
  if (wo.source === "text" && wo.createdById) {
    const db = await getDb();
    const [u] = await db.select().from(users).where(eq(users.id, wo.createdById));
    const phone = u?.smsConsentAt ? toE164(u.phone) : null;
    return phone ? { phone, name: u.name, userId: u.id } : null;
  }
  if (wo.source === "text" || (wo.source === "public" && wo.reporterSmsConsent)) {
    const phone = toE164(wo.reporterContact);
    return phone ? { phone, name: wo.reporterName, userId: null } : null;
  }
  return null;
}

export async function sendDoneText(org: Organization, wo: WorkOrder, sentById: string): Promise<{ ok: boolean; to: string; reason: string | null } | null> {
  const who = await reporterToText(wo);
  if (!who) return null;
  const body = `${senderName(org, LEGAL.brand)}: ${templateText(org, "done", { number: String(wo.number), title: wo.title.replace(/[.!?…]+$/, "").slice(0, 80) })} ${FOOTER}`;
  const res = await sendSmsDetailed(who.phone, body, { orgId: org.id, workOrderId: wo.id, userId: who.userId, sentById });
  return { ok: res.ok, to: who.name ?? wo.reporterContact ?? who.phone, reason: res.reason };
}
