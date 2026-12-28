"use server";
import { eventsEnabled, eventsPausedMessage } from "@/lib/events-switch";
import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { schema, getDb } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { requester } from "@/lib/requester";
import { str, type ActionState } from "@/lib/form";
import { sendSmsDetailed, smsConfigured } from "@/lib/sms";
import { FOOTER, senderName } from "@/lib/sms-templates";
import { LEGAL } from "@/lib/legal";
import { sendEmailStatus, emailConfigured } from "@/lib/notify";

export async function updateRequester(
  id: string,
  op: "save" | "send",
  _: ActionState,
  fd: FormData,
): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org, user, home } = await requireAdmin();
  if (home || !z.uuid().safeParse(id).success) return { error: "Use your own organization." };
  const db = await getDb(),
    w = schema.workOrders,
    e = schema.workOrderEvents;
  const where = and(eq(w.id, id), eq(w.orgId, org.id), isNotNull(w.asanaItemId));
  const [wo] = await db.select().from(w).where(where);
  if (!wo) return { error: "Work order unavailable." };
  if (op === "save") {
    const fields = requester(fd);
    if (!fields) return { error: "Check email and US mobile. Text consent requires a number." };
    await db.update(w).set(fields).where(where);
    revalidatePath("/work-orders/" + id);
    return { ok: "Contact saved. Nothing sent." };
  }
  const body = str(fd, "body", 1000),
    attempt = str(fd, "attempt");
  const text = fd.get("channel") === "text";
  const to = text ? wo.reporterContact : wo.reporterEmail;
  if (
    op !== "send" ||
    fd.get("send") !== "yes" ||
    !body ||
    !z.uuid().safeParse(attempt).success ||
    !to ||
    to !== fd.get("to") ||
    (text ? !wo.reporterSmsConsent || !smsConfigured() : !emailConfigured() || fd.get("channel") !== "email")
  )
    return { error: "Check the recipient, consent and message before sending." };
  const [reserved] = await db
    .insert(e)
    .values({
      id: attempt,
      orgId: org.id,
      workOrderId: id,
      userId: user.id,
      type: "comment",
      body: "Requester update pending. Check delivery before retrying.",
    })
    .onConflictDoNothing()
    .returning();
  if (!reserved) return { error: "Already submitted. Check activity before trying again." };
  let status: string;
  if (text) {
    const r = await sendSmsDetailed(to, senderName(org, LEGAL.brand) + ": " + body + " " + FOOTER, {
      orgId: org.id,
      workOrderId: id,
      sentById: user.id,
    });
    status = r.ok ? "sent" : r.uncertain ? "uncertain" : "failed";
  } else status = await sendEmailStatus({ to, subject: "Work order #" + wo.number + " update", text: body });
  await db
    .update(e)
    .set({ body: (text ? "Text" : "Email") + " to requester · " + status + "\n" + body })
    .where(and(eq(e.id, attempt), eq(e.orgId, org.id)));
  revalidatePath("/work-orders/" + id);
  revalidatePath("/messages", "layout");
  return status === "sent"
    ? { ok: "Submitted for delivery." }
    : {
        error:
          status === "uncertain"
            ? "Delivery uncertain. Check before retrying."
            : "Delivery failed. Check contact details.",
      };
}
