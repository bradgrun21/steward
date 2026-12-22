"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { rateLimited } from "@/lib/form";
import { editEmail, getEmailPreview, sendNow } from "@/lib/scheduled-mail";
import type { MailContent } from "@/lib/scheduled-store";

export async function previewScheduledEmail(id: string) {
  const { org } = await requireAdmin();
  return getEmailPreview(org, id, await baseUrl());
}

export async function saveScheduledEmail(id: string, version: string, body: MailContent | null) {
  const { org, user } = await requireAdmin();
  const result = await editEmail(org, user.id, id, await baseUrl(), version, body);
  if (result.ok) revalidatePath("/messages/scheduled");
  return result;
}

export async function sendScheduledNow(channel: "email" | "sms", id: string, expected: string | null) {
  const { org, user } = await requireAdmin();
  if (await rateLimited(`scheduled-send:${org.id}:${user.id}`, 30, 60 * 60 * 1000))
    return { ok: false as const, error: "Too many sends this hour. Please try again later." };
  const result = await sendNow(org, user.id, await baseUrl(), channel, id, expected);
  revalidatePath("/messages", "layout");
  return result;
}
