import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization, Vendor, WorkOrder } from "@/db/schema";
import { ACTIVE_STATUSES } from "./constants";
import { addDays, formatSchedule, todayIn } from "./dates";
import { vendorLink } from "./dispatch";
import { sendEmail } from "./notify";
import { reminderSms, sendSms } from "./sms";
import { ensureListToken, visitLink } from "./visit";

const { workOrders, workOrderEvents, vendors, organizations, focusItems } = schema;

export const REMINDER_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "No reminder" },
  { value: "0", label: "The morning of the visit" },
  { value: "1", label: "1 day before" },
  { value: "2", label: "2 days before" },
  { value: "3", label: "3 days before" },
  { value: "7", label: "A week before" },
];

export function parseReminder(v: string): number | null {
  return REMINDER_OPTIONS.some((o) => o.value === v) && v !== "" ? Number(v) : null;
}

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
    listToken && base ? `Your full list with the map:\n${visitLink(base, listToken)}` : null,
  ];
  return { subject: `Reminder from ${org.name}: ${wo.title}`, text: lines.filter(Boolean).join("\n\n"), focusCount: items.length };
}

/** Sends one reminder and records it on the work order, whether or not email went out. */
export async function sendReminder(org: Organization, wo: WorkOrder, vendor: Vendor, base: string, userId: string | null = null) {
  const db = await getDb();
  const msg = await reminderMessage(org, wo, base, await ensureListToken(vendor));
  const emailed = vendor.email ? await sendEmail({ to: vendor.email, subject: msg.subject, text: msg.text }) : false;
  const when = wo.scheduledFor ? formatSchedule(wo.scheduledFor) : null;
  const texted =
    vendor.smsConsentAt && vendor.phone
      ? await sendSms(vendor.phone, reminderSms(org, wo.number, when, wo.vendorToken && base ? vendorLink(base, wo.vendorToken) : null), {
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

/**
 * Sends every reminder that has come due. Safe to call often: each work
 * order is reminded once.
 */
export async function sendDueReminders(base: string, orgId?: string): Promise<number> {
  const db = await getDb();
  const rows = await db
    .select({ wo: workOrders, vendor: vendors, org: organizations })
    .from(workOrders)
    .innerJoin(vendors, eq(vendors.id, workOrders.vendorId))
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
    // not before the reminder day, and not for visits that are already well past
    if (addDays(visit, -wo.reminderDays!) > today || visit < addDays(today, -1)) continue;
    await sendReminder(org, wo, vendor, base);
    sent++;
  }
  return sent;
}
