"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { str, type ActionState } from "@/lib/form";
import { contacts } from "@/lib/inbox";
import { sendSms, smsConfigured } from "@/lib/sms";

const { smsMessages } = schema;

/** Sends a text from the Messages screen. Only to people who agreed to texts or who texted first. */
export async function sendReply(phone: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireAdmin();
  if (!/^1\d{10}$/.test(phone)) return { error: "That isn't a number we can text." };
  const body = str(fd, "body", 1000);
  if (!body) return { error: "Type a message first." };
  if (!smsConfigured()) return { error: "Texting isn't switched on yet." };
  const db = await getDb();
  const who = (await contacts(org.id)).get(phone);
  const [theyTexted] = await db
    .select({ id: smsMessages.id })
    .from(smsMessages)
    .where(and(eq(smsMessages.orgId, org.id), eq(smsMessages.phone, phone), eq(smsMessages.direction, "in")))
    .limit(1);
  if (!who?.canText && !theyTexted) return { error: "This person hasn't agreed to get texts." };
  const ok = await sendSms(phone, body, { orgId: org.id, vendorId: who?.vendorId ?? null, sentById: user.id });
  revalidatePath("/messages", "layout");
  return ok ? { ok: "Sent" } : { error: "It couldn't be sent. They may have opted out, or the number can't get texts." };
}

/** Opening a conversation marks its texts as read, which clears the count in the menu. */
export async function markRead(phone: string) {
  const { org } = await requireAdmin();
  if (!/^1\d{10}$/.test(phone)) return;
  const db = await getDb();
  const changed = await db
    .update(smsMessages)
    .set({ readAt: new Date() })
    .where(and(eq(smsMessages.orgId, org.id), eq(smsMessages.phone, phone), isNull(smsMessages.readAt)))
    .returning({ id: smsMessages.id });
  if (changed.length) revalidatePath("/", "layout");
}
