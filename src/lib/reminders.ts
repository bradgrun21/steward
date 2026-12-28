import { automaticVendorSends } from "@/lib/vendor-switch";
import { deliverMail, deliverText, emailSlot, fillLinks } from "./scheduled-outbox";
import { scheduledBody } from "./scheduled-delivery";
import { reminderText } from "./scheduled-sms";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization, Vendor, WorkOrder } from "@/db/schema";
import { ACTIVE_STATUSES } from "./constants";
import { localNow } from "./brief-rules";
import { addDays, formatSchedule, todayIn } from "./dates";
import { vendorLink } from "./dispatch";
import { sendEmail } from "./notify";
import { reminderSms, sendSms } from "./sms";
import { ensureListToken, visitLink } from "./visit";

const { workOrders, workOrderEvents, vendors, organizations, focusItems } = schema;

export { REMINDER_OPTIONS, parseReminder } from "./reminder-options";

/** The day the vendor is expected: the date they scheduled, otherwise the due date. */
export function visitDate(wo: Pick<WorkOrder, "scheduledFor" | "dueDate">): string | null {
  return wo.scheduledFor ? wo.scheduledFor.slice(0, 10) : wo.dueDate;
}

/** The summary a vendor gets: what the job is, when, and what to focus on. */
export async function reminderEmail(org: Organization, wo: WorkOrder, withLinks: boolean, withList = true) {
  const db = await getDb();
  const items = await db
    .select()
    .from(focusItems)
    .where(and(eq(focusItems.workOrderId, wo.id), eq(focusItems.done, false)))
    .orderBy(asc(focusItems.createdAt));
  const when = wo.scheduledFor ? formatSchedule(wo.scheduledFor) : wo.dueDate ? formatSchedule(wo.dueDate) : null;
  const lines = [
    `A reminder from ${org.name}: ${wo.title}${when ? `, ${wo.scheduledFor ? "scheduled for" : "due"} ${when}` : ""}.`,
    wo.description || null,
    items.length
      ? `Please pay attention to these this visit:\n${items
          .map((f, i) => `${i + 1}. ${f.note || "See photo"}${f.photos.length ? ` (${f.photos.length} photo${f.photos.length === 1 ? "" : "s"})` : ""}`)
          .join("\n")}`
      : null,
    wo.vendorToken && withLinks ? "Details and photos:\n[link 1]" : null,
    wo.vendorToken && withLinks
      ? "Who else needs this to do the job? Open the link above and add the technician who will be there, with their mobile number or email. We'll send them the details and ask for pictures when the work is done."
      : null,
    withList && withLinks ? `Your full list with the map:\n[link ${wo.vendorToken ? 2 : 1}]` : null,
  ];
  return { subject: `Reminder from ${org.name}: ${wo.title}`, text: lines.filter(Boolean).join("\n\n"), focusCount: items.length };
}

export function reminderSlot(org: Organization, wo: WorkOrder, vendor: Vendor) {
  return emailSlot(org.id, "reminder", visitDate(wo)!, vendor.email ? [vendor.email] : [],
    [wo.id, wo.scheduledFor, wo.dueDate, wo.reminderDays, vendor.id]);
}

export async function reminderMessage(org: Organization, wo: WorkOrder, base: string, listToken?: string) {
  const msg = await reminderEmail(org, wo, !!base, !!listToken);
  const links = [wo.vendorToken && vendorLink(base, wo.vendorToken), listToken && visitLink(base, listToken)].filter((x): x is string => !!x);
  return { ...fillLinks(msg, links), focusCount: msg.focusCount };
}

/** Explicit work-order sends remain independent. Scheduled sends claim each channel separately. */
export async function sendReminder(org: Organization, wo: WorkOrder, vendor: Vendor, base: string,
  userId: string | null = null, only?: "email" | "sms") {
  const db = await getDb();
  if (!automaticVendorSends && !userId) return false;
  const scheduled = userId === null || !!only;
  const link = wo.vendorToken && base ? vendorLink(base, wo.vendorToken) : null;
  const msg = await reminderEmail(org, wo, !!base);
  let emailed = false, texted = false;
  if (only !== "sms" && vendor.email) {
    const list = base ? visitLink(base, await ensureListToken(vendor)) : null;
    const links = [link, list].filter((v): v is string => !!v);
    emailed = scheduled
      ? !!(await deliverMail(org.id, reminderSlot(org, wo, vendor), msg, links)).emailed
      : await sendEmail({ to: vendor.email, ...fillLinks(msg, links) });
  }
  if (only !== "email" && vendor.smsConsentAt && vendor.phone) {
    const when = wo.scheduledFor ? formatSchedule(wo.scheduledFor) : null;
    const original = reminderSms(org, wo.number, when, link);
    const template = reminderText(org, wo, vendor);
    const log = { orgId: org.id, vendorId: vendor.id, workOrderId: wo.id, sentById: userId };
    texted = scheduled
      ? (await deliverText(org.id, visitDate(wo)!, template.id, vendor.phone, await scheduledBody(org.id, template, link, original), log, link)).ok
      : await sendSms(vendor.phone, original, log);
  }
  const how = [emailed ? "emailed" : null, texted ? "texted" : null].filter(Boolean).join(" and ");
  // An early send for one channel must leave the other channel on the timer.
  if (!only) await db.update(workOrders).set({ reminderSentAt: new Date() }).where(and(eq(workOrders.id, wo.id), eq(workOrders.orgId, org.id)));
  if (scheduled && !how) return false;
  await db.insert(workOrderEvents).values({
    orgId: org.id, workOrderId: wo.id, userId, type: "vendor",
    body: how
      ? `Reminder ${how} to ${vendor.name}${msg.focusCount ? ` with ${msg.focusCount} focus item${msg.focusCount === 1 ? "" : "s"}` : ""}`
      : `A reminder to ${vendor.name} could not be sent. Check their contact details and messaging settings.`,
  });
  return emailed || texted;
}

/** Reminders wait for this hour, so nobody is texted in the middle of the night. */
export const REMINDER_HOUR = 7;

/**
 * Sends every reminder that has come due. Safe to call often: each work
 * order is reminded once. Any that couldn't go are added to `problems`.
 */
export async function sendDueReminders(base: string, orgId?: string, problems: string[] = []): Promise<number> {
  if (!automaticVendorSends) return 0;
  const db = await getDb();
  const rows = await db
    .select({ wo: workOrders, vendor: vendors, org: organizations })
    .from(workOrders)
    .innerJoin(vendors, and(eq(vendors.id, workOrders.vendorId), eq(vendors.orgId, workOrders.orgId)))
    .innerJoin(organizations, eq(organizations.id, workOrders.orgId))
    .where(
      and(
        orgId ? eq(workOrders.orgId, orgId) : undefined,
        inArray(workOrders.status, ACTIVE_STATUSES),
        inArray(workOrders.vendorStatus, ["sent", "accepted"]),
        isNotNull(workOrders.reminderDays),
        isNull(workOrders.reminderSentAt),
      ),
    )
    .limit(200);
  let sent = 0;
  for (const { wo, vendor, org } of rows) {
    const visit = visitDate(wo);
    if (!visit) continue;
    const today = todayIn(org.timezone);
    const hour = localNow(org.timezone).hour;
    if (hour < REMINDER_HOUR || hour >= 21) continue;
    // not before the reminder day, and not for visits that are already well past
    if (addDays(visit, -wo.reminderDays!) > today || visit < addDays(today, -1)) continue;
    try {
      if (await sendReminder(org, wo, vendor, base)) sent++;
      else problems.push(`${org.name}: the reminder to ${vendor.name} for #${wo.number} ${wo.title} couldn't be sent.`);
    } catch (e) {
      console.error(`Reminder failed for work order ${wo.id}:`, e);
      problems.push(`${org.name}: the reminder to ${vendor.name} for #${wo.number} ${wo.title} failed.`);
    }
  }
  return sent;
}
