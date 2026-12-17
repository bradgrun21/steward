"use server";

import { requireAdmin } from "@/lib/auth";
import { ask } from "@/lib/ask";
import { rateLimited, str } from "@/lib/form";

export type AskState = { question: string; answer?: string; refs?: Record<string, string>; error?: string } | undefined;

export async function askSteward(_prev: AskState, fd: FormData): Promise<AskState> {
  const { org, user } = await requireAdmin();
  const question = str(fd, "question", 1000);
  if (question.length < 3) return { question, error: "Type a question first." };
  if (await rateLimited(`ask:${user.id}`, 30, 60 * 60 * 1000)) return { question, error: "That's a lot of questions this hour. Try again a little later." };
  const res = await ask(org, question);
  return res.ok ? { question, answer: res.text, refs: res.refs } : { question, error: res.reason };
}
