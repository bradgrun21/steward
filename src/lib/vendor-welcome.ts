import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/db";
import type { Vendor } from "@/db/schema";
import { sendSmsDetailed, toE164, WELCOME_SMS } from "./sms";

const { vendors, scheduledDeliveries: deliveries } = schema;
type VendorFields = Pick<
  Vendor,
  | "name"
  | "trades"
  | "siteIds"
  | "contactName"
  | "email"
  | "phone"
  | "address"
  | "notes"
  | "preferred"
  | "active"
>;
type SaveResult = { error: string; saved?: boolean } | { saved: true; error?: never };
const stale = { error: "This form changed or was already used. Refresh Vendors before saving again." };

/** Called after the vendor editor checks the current user's permissions and fields.
 * Record consent and claim the approved welcome in one transaction, never send from inside it. */
export async function saveVendorRecord(
  db: DB,
  orgId: string,
  userId: string,
  id: string | null,
  values: VendorFields,
  fd: FormData,
): Promise<SaveResult> {
  if (fd.get("vendorOrg") !== orgId || (id !== null && !z.uuid().safeParse(id).success)) return stale;
  const agreed = fd.get("smsConsent") === "on";
  const to = toE164(values.phone);
  if (agreed && (!to || !/^[+(). 0-9-]+$/.test(values.phone ?? "")))
    return { error: "Enter a US mobile number with area code, or uncheck the vendor consent box." };
  const attempt = z.uuid().safeParse(fd.get("welcomeAttempt"));
  const saved = await db.transaction(async (tx) => {
    const where = and(eq(vendors.orgId, orgId), id ? eq(vendors.id, id) : undefined);
    const [prior] = id
      ? await tx
          .select({ at: vendors.smsConsentAt, phone: vendors.phone })
          .from(vendors)
          .where(where)
          .for("update")
      : [];
    if (id && !prior) return stale;
    const retained = agreed && to && to === toE164(prior?.phone) ? prior?.at : null;
    let claim: string | null = null;
    if (agreed && !retained) {
      if (!attempt.success || !to || fd.get("approveWelcome") !== to || fd.get("welcomeBody") !== WELCOME_SMS)
        return { error: "Check the welcome text and its exact recipient, then approve it before saving." };
      // Reuse the delivery ledger for a one-use form ID. A replay after STOP
      // cannot silently restore consent or cause a second attempt.
      claim = "vendor-welcome-" + attempt.data;
      const [won] = await tx
        .insert(deliveries)
        .values({ orgId, key: claim, day: new Date().toISOString().slice(0, 10) })
        .onConflictDoNothing()
        .returning({ key: deliveries.key });
      if (!won) return stale;
    }
    const fields = { ...values, smsConsentAt: agreed ? (retained ?? new Date()) : null };
    const [row] = id
      ? await tx.update(vendors).set(fields).where(where).returning({ id: vendors.id })
      : await tx
          .insert(vendors)
          .values({ ...fields, orgId })
          .returning({ id: vendors.id });
    return { vendorId: row.id, claim, consentAt: fields.smsConsentAt };
  });
  if ("error" in saved) return saved;
  if (!saved.claim || !to) return { saved: true };
  const target = and(eq(deliveries.orgId, orgId), eq(deliveries.key, saved.claim));
  const [current] = await db
    .select({ at: vendors.smsConsentAt, phone: vendors.phone })
    .from(vendors)
    .where(and(eq(vendors.id, saved.vendorId), eq(vendors.orgId, orgId)));
  if (!current?.at || +current.at !== Number(saved.consentAt) || toE164(current.phone) !== to)
    return { saved: true, error: "The vendor's number or consent changed. No welcome text was sent." };
  const result = await sendSmsDetailed(to, WELCOME_SMS, {
    orgId,
    vendorId: saved.vendorId,
    sentById: userId,
  });
  await db
    .update(deliveries)
    .set({ state: result.ok ? "sent" : "uncertain", updatedAt: new Date() })
    .where(target);
  if (!result.ok)
    return {
      saved: true,
      error: result.uncertain
        ? "Vendor saved. Welcome delivery is uncertain. Check the provider before contacting them again."
        : "Vendor saved. The welcome text was not sent. Check the number and texting settings.",
    };
  return { saved: true };
}
