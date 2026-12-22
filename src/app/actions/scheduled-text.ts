"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { scheduledMessages } from "@/lib/scheduled";
import { validateScheduledEdit, writeScheduledEdit } from "@/lib/scheduled-edits";

export async function saveScheduledText(
  id: string, expected: string | null, body: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { org, user } = await requireAdmin();
  const edit = validateScheduledEdit(id, expected, body);
  if (!edit.ok) return edit;
  const messages = await scheduledMessages(org);
  const result = await writeScheduledEdit(await getDb(), org.id, user.id, messages, edit);
  if (result.ok) revalidatePath("/messages/scheduled");
  return result;
}
