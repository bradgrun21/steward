"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { rateLimited, str, type ActionState } from "@/lib/form";
import { draftLetter } from "@/lib/report-letter";
import { MONTH } from "@/lib/report-math";

const { reportNotes } = schema;

async function keep(orgId: string, month: string, body: string) {
  const db = await getDb();
  if (!body.trim()) {
    await db.delete(reportNotes).where(and(eq(reportNotes.orgId, orgId), eq(reportNotes.month, month)));
  } else {
    await db
      .insert(reportNotes)
      .values({ orgId, month, body })
      .onConflictDoUpdate({ target: [reportNotes.orgId, reportNotes.month], set: { body, updatedAt: new Date() } });
  }
  revalidatePath("/reports/monthly");
}

export async function saveReportNote(month: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireAdmin();
  if (!MONTH.test(month)) return { error: "Choose the month again." };
  const body = str(fd, "body", 4000);
  await keep(org.id, month, body);
  return { ok: body.trim() ? "Saved. It prints at the top of the report." : "Note removed." };
}

/** Writes a first draft over whatever is there; the form asks before replacing a note. */
export async function draftReportNote(month: string, _prev: ActionState, _fd: FormData): Promise<ActionState> {
  const { org, user } = await requireAdmin();
  if (!MONTH.test(month)) return { error: "Choose the month again." };
  if (await rateLimited(`letter:${user.id}`, 20, 60 * 60 * 1000)) return { error: "That's a lot of drafts this hour. Try again a little later." };
  const res = await draftLetter(org, month);
  if (!res.ok) return { error: res.reason };
  await keep(org.id, month, res.text);
  return { ok: "Draft written. Read it and change anything that isn't right." };
}
