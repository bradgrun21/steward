"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { str, type ActionState } from "@/lib/form";
import { contacts } from "@/lib/inbox";
import { sendSmsDetailed } from "@/lib/sms";
import { nameProblem, templateProblem, TEMPLATES } from "@/lib/sms-templates";

const { smsMessages } = schema;

/** Sends a text from the Messages screen. Only to people who agreed to texts or who texted first. */
export async function sendReply(phone: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireAdmin();
  if (!/^1\d{10}$/.test(phone)) return { error: "That isn't a number we can text." };
  const body = str(fd, "body", 1000);
  if (!body) return { error: "Type a message first." };
  const db = await getDb();
  const who = (await contacts(org.id)).get(phone);
  const [theyTexted] = await db
    .select({ id: smsMessages.id })
    .from(smsMessages)
    .where(and(eq(smsMessages.orgId, org.id), eq(smsMessages.phone, phone), eq(smsMessages.direction, "in")))
    .limit(1);
  if (!who?.canText && !theyTexted) return { error: "This person hasn't agreed to get texts." };
  const sent = await sendSmsDetailed(phone, body, { orgId: org.id, vendorId: who?.vendorId ?? null, sentById: user.id });
  revalidatePath("/messages", "layout");
  return sent.ok ? { ok: "Sent" } : { error: `It couldn't be sent. ${sent.reason}` };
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

/** The name this organisation's texts open with. Blank goes back to the operator's name. */
export async function saveSmsName(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireAdmin();
  const name = str(fd, "smsName", 80).replace(/\s+/g, " ").replace(/:+$/, "").trim();
  const problem = name ? nameProblem(name) : null;
  if (problem) return { error: problem };
  const db = await getDb();
  await db.update(schema.organizations).set({ smsName: name || null }).where(eq(schema.organizations.id, org.id));
  revalidatePath("/messages", "layout");
  return { ok: name ? `Saved. Texts now start with "${name}:"` : "Saved. Texts use the default name." };
}

/** This organisation's wording for the automatic texts. A blank box goes back to the standard wording. */
export async function saveSmsTemplates(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireAdmin();
  const own: Record<string, string> = {};
  for (const t of TEMPLATES) {
    const text = str(fd, t.key, 1000).replace(/\s+/g, " ").trim();
    if (!text || text === t.text) continue;
    const problem = templateProblem(t, text);
    if (problem) return { error: `${t.label}: ${problem}` };
    own[t.key] = text;
  }
  const db = await getDb();
  await db.update(schema.organizations).set({ smsTemplates: own }).where(eq(schema.organizations.id, org.id));
  revalidatePath("/messages", "layout");
  return { ok: "Saved" };
}
