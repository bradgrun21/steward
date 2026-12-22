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
export async function reminderMessage(org: Organization, wo: WorkOrder, base: string, listToken?: string) {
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
    wo.vendorToken && base ? `Details and photos:\n${vendorLink(base, wo.vendorToken)}` : null,
    wo.vendorToken && base
      ? "Who else needs this to do the job? Open the link above and add the technician who will be there, with their mobile number or email. We'll send them the details and ask for pictures when the work is done."
      : null,
    listToken && base ? `Your full list with the map:\n${visitLink(base, listToken)}` : null,
  ];
  return { subject: `Reminder from ${org.name}: ${wo.title}`, text: lines.filter(Boolean).join("\n\n"), focusCount: items.length };
}

/** Sends one reminder and records it on the work order, whether or not email went out. */
export async function sendReminder(org: Organization, wo: WorkOrder, vendor: Vendor, base: string, userId: string | null = null) {
  const db = await getDb();
  const msg = await reminderMessage(org, wo, base, await ensureListToken(vendor));
  const when = wo.scheduledFor ? formatSchedule(wo.scheduledFor) : null;
  const link = wo.vendorToken && base ? vendorLink(base, wo.vendorToken) : null;
  const original = reminderSms(org, wo.number, when, link);
  const body = userId === null && vendor.smsConsentAt && vendor.phone
    ? await scheduledBody(org.id, reminderText(org, wo, vendor), link, original)
    : original;
  const emailed = vendor.email ? await sendEmail({ to: vendor.email, subject: msg.subject, text: msg.text }) : false;
  const texted =
    vendor.smsConsentAt && vendor.phone
      ? await sendSms(vendor.phone, body, {
          orgId: org.id,
          vendorId: vendor.id,
          workOrderId: wo.id,
          sentById: userId,
        })
      : false;
  const how = [emailed ? "emailed" : null, texted ? "texted" : null].filter(Boolean).join(" and ");
  await db.update(workOrders).set({ reminderSentAt: new Date() }).where(eq(workOrders.id, wo.id));
  await db.insert(workOrderEvents).values({
    orgId: org.id,
    workOrderId: wo.id,
    userId,
    type: "vendor",
    body: how
      ? `Reminder ${how} to ${vendor.name}${msg.focusCount ? ` with ${msg.focusCount} focus item${msg.focusCount === 1 ? "" : "s"}` : ""}`
      : `A reminder to ${vendor.name} was due but could not be sent (${vendor.email ? "email isn't set up" : "the vendor has no email address"}). Send them the link yourself.`,
  });
  return emailed || texted;
}

/** Reminders wait for this hour, so nobody is texted in the middle of the night. */
export const REMINDER_HOUR = 7;

/**
 * Sends every reminder that has come due. Safe to call often: each work
 * order is reminded once.
 */
export async function sendDueReminders(base: string, orgId?: string): Promise<number> {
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
    await sendReminder(org, wo, vendor, base);
    sent++;
  }
  return sent;
}
