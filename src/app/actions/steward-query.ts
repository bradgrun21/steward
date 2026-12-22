"use server";

import { getDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { aiConfigured } from "@/lib/nameplate";
import { readSteward, type StewardReply } from "@/lib/steward-query";
import { askSteward } from "./ask";

// Reuse Ask's own admin check, hourly allowance and read-only tools.
async function askBusiness(question: string): Promise<StewardReply> {
  const form = new FormData();
  form.set("question", question);
  const result = await askSteward(undefined, form);
  return result?.answer
    ? { matches: [], answer: result.answer, refs: result.refs }
    : { matches: [], error: result?.error ?? "Try asking again in a moment." };
}

export async function querySteward(question: string, path: string): Promise<StewardReply> {
  const session = await requireSession();
  const ask = session.user.role === "admin" && aiConfigured() ? askBusiness : null;
  return readSteward(await getDb(), session, question, path, ask);
}
