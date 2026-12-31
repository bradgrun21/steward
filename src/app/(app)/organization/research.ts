"use server";

import { searchBusiness } from "@/lib/owner-search";
import { getDb } from "@/db";
import { getSession } from "@/lib/auth";
import { numberKey } from "@/lib/owner-model";
import { matchesSite, readCandidates, type Candidate } from "@/lib/owner-research";
import { ownerScope } from "@/lib/owner-scope";
import { ownerBook } from "@/lib/owner-store";

export async function searchContacts(id: string): Promise<{ error?: string; results?: Candidate[] }> {
  const denied = { error: "Access unavailable." };
  if (typeof id !== "string" || !/^[a-z0-9-]{1,72}$/.test(id)) return denied;
  const session = await getSession();
  if (!session || !(await ownerScope(session))) return denied;
  const db = await getDb();
  const lead = (await ownerBook(db, session)).leads.find((item) => item.id === id);
  if (!lead || lead.blocked) return { error: "Lead unavailable. Refresh the dashboard." };
  if (!process.env.ANTHROPIC_API_KEY) return { error: "AI contact research is unavailable." };

  try {
    const blocks = await searchBusiness(lead);
    if (!(await ownerScope(session, db))) return denied;
    const results = readCandidates(blocks).filter(c => matchesSite(lead, c) &&
      !lead.removedSources?.includes(c.href) && !lead.rejectedNumbers?.includes(numberKey(c.phone)));
    return results.length ? { results } : { error: "No public business contact could be confirmed from a cited page." };
  } catch {
    return { error: "Contact research failed. Check search availability and try again." };
  }
}
