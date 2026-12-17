"use server";

import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { baseUrl } from "@/lib/base-url";
import { notifyStaff } from "@/lib/notify";
import { optional, rateLimited, str, type ActionState } from "@/lib/form";
import { ownedId } from "@/lib/queries";
import { savePhotos } from "@/lib/uploads";
import { createWorkOrder } from "@/lib/work-orders";
import { triageSoon } from "@/lib/triage";

const { organizations, assets, locations } = schema;

/** The public "report a problem" form. No login: anyone with the link or QR code can use it. */
export async function submitReport(orgSlug: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  // Honeypot: real people never see or fill this field.
  if (str(fd, "website")) redirect(`/report/${orgSlug}/thanks`);
  if (await rateLimited("report", 12, 60 * 60 * 1000))
    return { error: "Too many reports from this device. Please try again later." };

  const db = await getDb();
  const [org] = await db.select().from(organizations).where(eq(organizations.slug, orgSlug)).limit(1);
  if (!org) return { error: "This reporting link is no longer active." };

  const title = str(fd, "title", 200);
  if (!title) return { error: "Tell us briefly what's wrong." };

  let assetId: string | null = null;
  let locationId = await ownedId(locations, org.id, str(fd, "locationId"));
  const code = str(fd, "assetCode", 12);
  if (code) {
    const [a] = await db
      .select({ id: assets.id, locationId: assets.locationId })
      .from(assets)
      .where(and(eq(assets.code, code), eq(assets.orgId, org.id)));
    if (a) {
      assetId = a.id;
      locationId = locationId ?? a.locationId;
    }
  }
  let photos: string[];
  try {
    photos = await savePhotos(org.id, fd.getAll("photos"), 3);
  } catch (e) {
    return { error: (e as Error).message };
  }
  const contact = optional(fd, "reporterContact", 200);
  const smsConsent = fd.get("smsConsent") === "on";
  if (smsConsent && (contact ?? "").replace(/\D/g, "").length < 10)
    return { error: "To get text updates, enter your mobile number with area code. Or untick the text message box." };
  const where = str(fd, "where", 200);
  const details = optional(fd, "description", 3000);
  const made = await createWorkOrder({
    orgId: org.id,
    title,
    description: [where ? `Where: ${where}` : null, details].filter(Boolean).join("\n\n") || null,
    source: "public",
    assetId,
    locationId,
    reporterName: optional(fd, "reporterName", 120),
    reporterContact: contact,
    reporterSmsConsent: smsConsent,
    photos,
    base: await baseUrl(),
  });
  triageSoon(org.id, made.id, await baseUrl());
  await notifyStaff(
    org.id,
    null,
    `New report: ${title}`,
    `Someone reported a problem at ${org.name}.\n\n${title}\n\n${await baseUrl()}/work-orders`,
  );
  redirect(`/report/${orgSlug}/thanks`);
}
