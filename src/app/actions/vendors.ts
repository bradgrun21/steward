"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireSession, requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { ASSET_CATEGORIES } from "@/lib/constants";
import { dispatchWorkOrder } from "@/lib/dispatch";
import { int, optional, str, type ActionState, stillOn } from "@/lib/form";
import { sendEmail } from "@/lib/notify";
import { sendSms, WELCOME_SMS } from "@/lib/sms";
import { locationOptions } from "@/lib/queries";
import { ensureListToken, loadVisit, visitLink } from "@/lib/visit";

const { vendors, workOrders, workOrderEvents } = schema;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function saveVendor(id: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("vendors");
  const name = str(fd, "name", 200);
  if (!name) return { error: "Enter the vendor's name." };
  const email = str(fd, "email", 200).toLowerCase();
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "That email address doesn't look right." };
  const trades = fd.getAll("trades").filter((t): t is string => typeof t === "string" && ASSET_CATEGORIES.includes(t));
  if (!trades.length) return { error: "Choose at least one trade." };
  const sites = new Set((await locationOptions(org.id)).filter((l) => !l.parentId).map((l) => l.id));
  const siteIds = fd.getAll("siteIds").filter((s): s is string => typeof s === "string" && sites.has(s));

  const values = {
    name,
    trades,
    siteIds,
    contactName: optional(fd, "contactName", 120),
    email: email || null,
    phone: optional(fd, "phone", 40),
    address: optional(fd, "address", 300),
    notes: optional(fd, "notes"),
    preferred: fd.get("preferred") === "on",
    active: stillOn(fd, "active"),
  };
  const agreed = fd.get("smsConsent") === "on";
  if (agreed && (values.phone ?? "").replace(/\D/g, "").length < 10)
    return { error: "Enter the vendor's phone number with area code, or untick the text message box." };
  const db = await getDb();
  if (id) {
    // keep the date they first agreed; clear it when the box is unticked
    const [before] = await db.select({ at: vendors.smsConsentAt }).from(vendors).where(and(eq(vendors.id, id), eq(vendors.orgId, org.id)));
    const updated = await db
      .update(vendors)
      .set({ ...values, smsConsentAt: agreed ? (before?.at ?? new Date()) : null })
      .where(and(eq(vendors.id, id), eq(vendors.orgId, org.id)))
      .returning({ id: vendors.id });
    if (!updated.length) return { error: "That vendor no longer exists." };
    if (agreed && !before?.at) await sendSms(values.phone, WELCOME_SMS, { orgId: org.id, vendorId: id });
  } else {
    const [made] = await db.insert(vendors).values({ ...values, orgId: org.id, smsConsentAt: agreed ? new Date() : null }).returning({ id: vendors.id });
    if (agreed) await sendSms(values.phone, WELCOME_SMS, { orgId: org.id, vendorId: made.id });
  }
  revalidatePath("/", "layout");
  redirect("/vendors");
}

export async function dispatchAction(workOrderId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireSession();
  const vendorId = str(fd, "vendorId");
  if (!UUID.test(vendorId)) return { error: "Choose a vendor." };
  const db = await getDb();
  const [wo] = await db
    .select()
    .from(workOrders)
    .where(and(eq(workOrders.id, workOrderId), eq(workOrders.orgId, org.id)));
  const [vendor] = await db
    .select()
    .from(vendors)
    .where(and(eq(vendors.id, vendorId), eq(vendors.orgId, org.id), eq(vendors.active, true)));
  if (!wo || !vendor) return { error: "That work order or vendor no longer exists." };
  if (wo.status === "done" || wo.status === "cancelled") return { error: "Reopen the work order before sending it out." };
  if (wo.approvalStatus === "pending") return { error: "This work order needs approval before it can go to a vendor." };
  const { emailed, texted } = await dispatchWorkOrder(org, wo, vendor, {
    nte: int(fd, "nte"),
    userId: user.id,
    base: await baseUrl(),
  });
  revalidatePath(`/work-orders/${wo.id}`);
  return {
    ok: emailed || texted ? `${emailed && texted ? "Emailed and texted" : emailed ? "Emailed" : "Texted"} to ${vendor.name}.` : `Ready for ${vendor.name}. Send them the link shown here.`,
  };
}

export async function recallDispatch(workOrderId: string, _prev: ActionState): Promise<ActionState> {
  const { org, user } = await requireSession();
  const db = await getDb();
  const [wo] = await db
    .select()
    .from(workOrders)
    .where(and(eq(workOrders.id, workOrderId), eq(workOrders.orgId, org.id)));
  if (!wo?.vendorId) return { error: "This work order isn't with a vendor." };
  // Clearing the token makes the vendor's link stop working.
  await db
    .update(workOrders)
    .set({ vendorId: null, vendorToken: null, vendorStatus: null, dispatchedAt: null, scheduledFor: null })
    .where(eq(workOrders.id, wo.id));
  await db.insert(workOrderEvents).values({
    orgId: org.id,
    workOrderId: wo.id,
    userId: user.id,
    type: "vendor",
    body: "Recalled from the vendor; their link no longer works",
  });
  revalidatePath(`/work-orders/${wo.id}`);
  return { ok: "Recalled" };
}

/** Emails a vendor the link to their whole visit list. */
export async function emailVisit(vendorId: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("vendors");
  if (!/^[0-9a-f-]{36}$/.test(vendorId)) return { error: "Not found." };
  const db = await getDb();
  const [vendor] = await db
    .select()
    .from(vendors)
    .where(and(eq(vendors.id, vendorId), eq(vendors.orgId, org.id)));
  if (!vendor) return { error: "That vendor no longer exists." };
  if (!vendor.email) return { error: "This vendor has no email address. Copy the link and send it yourself." };
  const visit = await loadVisit(vendor);
  const link = visitLink(await baseUrl(), await ensureListToken(vendor));
  const lines = [
    ...visit.jobs.flatMap((j) => [`${j.n}. ${j.wo.title}`, ...j.lines.map((l) => `${l.n}. ${l.focus.note || "See photo"}`)]),
    ...visit.upcoming.flatMap((u) => u.lines.map((l) => `${l.n}. ${l.focus.note || "See photo"} (next ${u.task.title})`)),
  ];
  const ok = await sendEmail({
    to: vendor.email,
    subject: `Your list from ${org.name}`,
    text: `Here is everything open for you at ${org.name}:\n\n${lines.join("\n")}\n\nPhotos and the map with each one pinned:\n${link}`,
  });
  return ok ? { ok: `Emailed to ${vendor.name}` } : { error: "It couldn't be emailed. Copy the link and send it yourself." };
}
