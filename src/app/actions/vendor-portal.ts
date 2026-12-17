"use server";

import { checkBill } from "@/lib/watchdog";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { baseUrl } from "@/lib/base-url";
import { formatSchedule } from "@/lib/dates";
import { cents, rateLimited, str, type ActionState } from "@/lib/form";
import { notifyStaff } from "@/lib/notify";
import { readReportSoon } from "@/lib/report-reader";
import { saveDocument, savePhotos, type StoredFile } from "@/lib/uploads";
import { MAX_TECHS, loadTechJob, newTechToken, shareWithTech, techsFor } from "@/lib/job-techs";
import { parseEmails, parsePhones, showPhone } from "@/lib/brief-rules";

const { workOrders, workOrderEvents, vendors, documents, jobTechs, organizations } = schema;

// These actions are used by vendors, who have no login. The secret token in
// their link is the only credential, and it is tied to one work order.

async function load(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const db = await getDb();
  const [row] = await db
    .select({ wo: workOrders, vendor: vendors })
    .from(workOrders)
    .innerJoin(vendors, eq(vendors.id, workOrders.vendorId))
    .where(eq(workOrders.vendorToken, token))
    .limit(1);
  if (!row) return null;
  if (row.wo.status === "done" || row.wo.status === "cancelled") return null;
  return row;
}

async function record(wo: typeof workOrders.$inferSelect, body: string, subject: string) {
  const db = await getDb();
  await db.insert(workOrderEvents).values({ orgId: wo.orgId, workOrderId: wo.id, type: "vendor", body });
  await notifyStaff(wo.orgId, wo.assignedToId, `#${wo.number} ${subject}`, `${body}\n\n${await baseUrl()}/work-orders/${wo.id}`);
  revalidatePath(`/v/${wo.vendorToken}`);
}

const CLOSED = { error: "This link is no longer active. Please contact the facilities team." };

export async function vendorAccept(token: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (await rateLimited("vendor", 40, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const row = await load(token);
  if (!row) return CLOSED;
  const date = str(fd, "date");
  const time = str(fd, "time");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Choose the date you'll be on site." };
  if (time && !/^\d{2}:\d{2}$/.test(time)) return { error: "That time isn't valid." };
  const scheduledFor = time ? `${date}T${time}` : date;
  const db = await getDb();
  await db
    .update(workOrders)
    .set({ vendorStatus: "accepted", scheduledFor, status: row.wo.status === "open" ? "in_progress" : row.wo.status })
    .where(eq(workOrders.id, row.wo.id));
  await record(row.wo, `${row.vendor.name} accepted and scheduled ${formatSchedule(scheduledFor)}`, "accepted by vendor");
  return { ok: "Thanks, you're scheduled." };
}

export async function vendorDecline(token: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (await rateLimited("vendor", 40, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const row = await load(token);
  if (!row) return CLOSED;
  const reason = str(fd, "reason", 500);
  const db = await getDb();
  await db.update(workOrders).set({ vendorStatus: "declined", scheduledFor: null }).where(eq(workOrders.id, row.wo.id));
  await record(row.wo, `${row.vendor.name} declined${reason ? `: ${reason}` : ""}`, "declined by vendor");
  return { ok: "Thanks for letting us know." };
}

export async function vendorComplete(token: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (await rateLimited("vendor", 40, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const row = await load(token);
  if (!row) return CLOSED;
  const notes = str(fd, "notes", 4000);
  if (!notes) return { error: "Describe the work you did." };
  const exact = cents(fd, "invoiceAmount");
  const amount = exact === null ? null : Math.round(exact / 100);
  let photos: string[];
  let invoiceFile: StoredFile | null;
  let reportFile: StoredFile | null;
  try {
    photos = await savePhotos(row.wo.orgId, fd.getAll("photos"), 6);
    invoiceFile = await saveDocument(row.wo.orgId, fd.get("invoiceFile"));
    reportFile = await saveDocument(row.wo.orgId, fd.get("reportFile"));
  } catch (e) {
    return { error: (e as Error).message };
  }
  const db = await getDb();
  const files = [
    invoiceFile && { ...invoiceFile, kind: "invoice" as const },
    reportFile && { ...reportFile, kind: "report" as const },
  ].filter((f) => !!f);
  if (files.length) {
    await db
      .insert(documents)
      .values(files.map((f) => ({ ...f, orgId: row.wo.orgId, workOrderId: row.wo.id, byVendor: true })));
  }
  await db
    .update(workOrders)
    .set({
      vendorStatus: "completed",
      vendorNotes: notes,
      invoiceAmount: amount,
      invoiceCents: exact,
      invoiceNumber: str(fd, "invoiceNumber", 60) || row.wo.invoiceNumber,
      photos: [...row.wo.photos, ...photos],
    })
    .where(eq(workOrders.id, row.wo.id));
  const over = amount !== null && row.wo.nte !== null && amount > row.wo.nte;
  await record(
    row.wo,
    `${row.vendor.name} reported the work complete${amount !== null ? ` and billed $${amount.toLocaleString("en-US")}` : ""}${
      over ? ` (over the $${row.wo.nte!.toLocaleString("en-US")} limit)` : ""
    }: ${notes}`,
    "completed by vendor, ready for review",
  );
  if (amount !== null) await checkBill(row.wo.orgId, row.wo.id);
  if (reportFile && row.wo.pmTaskId) readReportSoon(row.wo.orgId, row.wo.id, reportFile.storedName);
  return { ok: "Thank you. The facilities team will review and close the job." };
}

/**
 * The vendor names someone else who needs the job: the technician who will be
 * there. That person is sent the details with their own link, and asked for
 * pictures when the work is done.
 */
export async function vendorAddTech(token: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (await rateLimited("vendor-tech", 15, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const row = await load(token);
  if (!row) return CLOSED;
  const name = str(fd, "name", 80);
  if (!name) return { error: "Enter their name." };
  const phoneText = str(fd, "phone", 40);
  const emailText = str(fd, "email", 200);
  const { phones, bad } = parsePhones(phoneText);
  if (bad.length || phones.length > 1) return { error: "Enter one 10-digit US mobile number." };
  const mail = parseEmails(emailText);
  if (mail.bad.length || mail.emails.length > 1) return { error: "That email address doesn't look right." };
  if (!phones.length && !mail.emails.length) return { error: "Enter a mobile number or an email address, so we can send them the details." };
  // texts only go to people who agreed: the vendor confirms that for their own technician
  if (phones.length && fd.get("agreed") !== "on") return { error: "Tick the box to confirm they agreed to get a text about this job." };
  const phone = phones[0] ? `1${phones[0]}` : null;
  const have = await techsFor(row.wo.id);
  if (have.length >= MAX_TECHS) return { error: `Up to ${MAX_TECHS} people per job.` };
  if (have.some((t) => (phone && t.phone === phone) || (mail.emails[0] && t.email === mail.emails[0]))) return { error: "They already have this job." };
  const db = await getDb();
  const [org] = await db.select().from(organizations).where(eq(organizations.id, row.wo.orgId));
  const [tech] = await db
    .insert(jobTechs)
    .values({ orgId: row.wo.orgId, workOrderId: row.wo.id, vendorId: row.vendor.id, name, phone, email: mail.emails[0] ?? null, token: newTechToken() })
    .returning();
  const sent = await shareWithTech(org, row.wo, row.vendor, tech, await baseUrl());
  const how = [sent.texted ? "texted" : null, sent.emailed ? "emailed" : null].filter(Boolean).join(" and ");
  const reach = [phone ? showPhone(phone.slice(1)) : null, tech.email].filter(Boolean).join(", ");
  await record(
    row.wo,
    `${row.vendor.name} listed ${name} (${reach}) as the technician. ${how ? `The job details were ${how} to them, with a request for pictures when the work is done.` : `The details could not be sent${sent.reason ? `: ${sent.reason}` : "."}`}`,
    "technician listed by vendor",
  );
  if (!how) return { error: `${name} was saved, but the details could not be sent${sent.reason ? `: ${sent.reason}` : "."} Please pass them along yourself.` };
  return { ok: `Sent to ${name}. They have the details and were asked to send pictures when the work is done.` };
}

/** Photos of the finished work, added by the technician from their own link. */
export async function techAddPhotos(token: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (await rateLimited("tech", 30, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const job = await loadTechJob(token);
  if (!job) return CLOSED;
  let photos: string[];
  try {
    photos = await savePhotos(job.wo.orgId, fd.getAll("photos"), 8);
  } catch (e) {
    return { error: (e as Error).message };
  }
  const note = str(fd, "note", 1000);
  if (!photos.length && !note) return { error: "Add at least one picture." };
  const db = await getDb();
  await db.update(workOrders).set({ photos: [...job.wo.photos, ...photos] }).where(eq(workOrders.id, job.wo.id));
  const what = [photos.length ? `${photos.length} photo${photos.length === 1 ? "" : "s"}` : null, note ? `"${note}"` : null].filter(Boolean).join(" with ");
  const body = `${job.tech.name}${job.vendor ? ` (${job.vendor.name})` : ""} sent ${what}`;
  await db.insert(workOrderEvents).values({ orgId: job.wo.orgId, workOrderId: job.wo.id, type: "vendor", body });
  await notifyStaff(job.wo.orgId, job.wo.assignedToId, `#${job.wo.number} pictures from the technician`, `${body}\n\n${await baseUrl()}/work-orders/${job.wo.id}`);
  revalidatePath(`/t/${token}`);
  return { ok: "Thank you. The pictures were added to the job." };
}
