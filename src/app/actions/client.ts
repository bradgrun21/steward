"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { schema } from "@/db";
import { approveOrder, rejectOrder } from "@/lib/approval";
import { requireClient } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { maybeAutoDispatch } from "@/lib/dispatch";
import { int, oneOf, optional, rateLimited, str, type ActionState } from "@/lib/form";
import { notifyStaff } from "@/lib/notify";
import { ownedId } from "@/lib/queries";
import { triageSoon } from "@/lib/triage";
import { savePhotos } from "@/lib/uploads";
import { createWorkOrder } from "@/lib/work-orders";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREVIEW = "This is a preview of what a client sees, so nothing was sent.";
const GONE = "Someone has already answered this one.";

/** The signed-in client, when they are allowed to decide on work. */
async function approver() {
  const s = await requireClient();
  if (s.preview) return { error: PREVIEW };
  if (!s.user.canApprove) return { error: "Your login can't approve work. Ask the facilities team." };
  return s;
}

export async function clientApprove(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const s = await approver();
  if ("error" in s) return s;
  const nte = int(fd, "nte");
  if (!nte || nte < 1) return { error: "Enter the most this may cost, in whole dollars." };
  const wo = UUID.test(id) ? await approveOrder(s.org, id, s.user.id, nte) : null;
  if (!wo) return { error: GONE };
  const base = await baseUrl();
  await notifyStaff(s.org.id, null, `Approved: #${wo.number} ${wo.title}`, `${s.user.name} at ${s.org.name} approved this, up to $${nte.toLocaleString("en-US")}.\n\n${base}/work-orders/${wo.id}`);
  // goes to the matching vendor only where the organisation has switched that on
  await maybeAutoDispatch({ ...s.org, defaultNte: nte }, wo, base);
  revalidatePath("/client", "layout");
  return { ok: "Approved. The facilities team has been told." };
}

export async function clientReject(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const s = await approver();
  if ("error" in s) return s;
  const reason = str(fd, "reason", 500);
  const wo = UUID.test(id) ? await rejectOrder(s.org, id, s.user.id, reason) : null;
  if (!wo) return { error: GONE };
  await notifyStaff(s.org.id, null, `Not approved: #${wo.number} ${wo.title}`, `${s.user.name} at ${s.org.name} turned this down.${reason ? `\n\n"${reason}"` : ""}\n\n${await baseUrl()}/work-orders/${wo.id}`);
  revalidatePath("/client", "layout");
  return { ok: "Turned down. The facilities team has been told." };
}

export async function clientReport(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { user, org, preview } = await requireClient();
  if (preview) return { error: PREVIEW };
  if (await rateLimited("client-report", 40, 60 * 60 * 1000)) return { error: "That's a lot of reports at once. Please try again in an hour, or call us." };
  const title = str(fd, "title", 200);
  if (!title) return { error: "Tell us briefly what's wrong." };
  let photos: string[];
  try {
    photos = await savePhotos(org.id, fd.getAll("photos"), 4);
  } catch (e) {
    return { error: (e as Error).message };
  }
  const base = await baseUrl();
  const where = str(fd, "where", 200);
  const made = await createWorkOrder({
    orgId: org.id,
    title,
    description: [where ? `Where: ${where}` : null, optional(fd, "description", 3000)].filter(Boolean).join("\n\n") || null,
    priority: oneOf(fd, "priority", ["normal", "urgent"] as const, "normal"),
    source: "public",
    locationId: await ownedId(schema.locations, org.id, str(fd, "locationId")),
    createdById: user.id,
    reporterName: user.name,
    reporterEmail: user.email,
    photos,
    base,
  });
  triageSoon(org.id, made.id, base);
  await notifyStaff(org.id, null, `New report${made.priority === "urgent" ? " (urgent)" : ""}: ${title}`, `${user.name} reported a problem at ${org.name}.\n\n${title}\n\n${base}/work-orders/${made.id}`);
  revalidatePath("/client", "layout");
  redirect(`/client/job/${made.id}?sent=1`);
}
