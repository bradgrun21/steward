"use server";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { getSession } from "@/lib/auth";
import { todayIn } from "@/lib/dates";
import { facts } from "@/lib/owner-fit";
import { opportunity, initial, profile, tracking, readMarketForm } from "@/lib/owner-model";
import { installDecisions } from "@/lib/owner-enrichment";
import { changeLead, type OutreachInput, type OutreachResult } from "@/lib/owner-outreach";
import { ownerScope } from "@/lib/owner-scope";
import { ownerBook, savedCard, saveRecord, importCards } from "@/lib/owner-store";

export async function saveOwner(form: FormData): Promise<{ error?: string; id?: string }> {
  const session = await getSession();
  if (!session || !(await ownerScope(session))) return { error: "Access unavailable." };
  const db = await getDb();
  const raw = Object.fromEntries(form);
  const validClient = async (id: string) =>
    Boolean(
      (
        await db
          .select({ id: schema.organizations.id })
          .from(schema.organizations)
          .where(eq(schema.organizations.id, id))
          .limit(1)
      )[0],
    );
  const invalid = { error: "Check the contact details, dates and field lengths." };
  const stale = { error: "This record changed. Refresh before saving again." };
  const invalidScoring = { error: "Check the scoring details." };
  const rankSettings = tracking.pick({ rankKeyword: true, rankDomain: true }).safeParse(raw);
  if (!rankSettings.success) return { error: "Use a short Google search term and a business website such as example.com. Leave either blank for automatic matching." };
  const revision = Number(raw.revision);
  let key: string, content: unknown;
  if (raw.mode === "add") {
    const findings = raw.site ? readMarketForm(raw) : null;
    if (findings && !findings.success) return invalidScoring;
    const id = randomUUID();
    const link = String(raw.portal ?? "").trim();
    const card = opportunity.safeParse({
      ...raw,
      id,
      kind: "Referral",
      market: findings?.data && (findings.data.site !== "Unknown" || findings.data.web !== "Unchecked" ||
        findings.data.trade !== "Unknown" || findings.data.rating || findings.data.reviews != null ||
        findings.data.capture || findings.data.booking || findings.data.access) ? findings.data : undefined,
      cities: [raw.city],
      checked: todayIn("America/Chicago"),
      portal: link,
      sources: link ? [{ label: "Contact link", href: link }] : [],
    });
    if (!card.success || revision !== 0)
      return { error: "Enter a name, city, service, reason and a valid email, phone or HTTPS contact link." };
    content = { card: card.data, progress: { ...initial, ...rankSettings.data } };
    key = "lead:" + id;
  } else if (raw.mode === "track") {
    const progress = tracking.safeParse({ stage: raw.stage, next: raw.next, notes: raw.notes, clientId: raw.clientId });
    if (!progress.success) return invalid;
    if (progress.data.clientId && !(await validClient(progress.data.clientId))) return invalid;
    const card = (await ownerBook(db, session)).leads.find((l) => l.id === raw.id);
    if (!card || card.revision !== revision) return stale;
    const current = facts(card);
    const findings = raw.site ? readMarketForm(raw, current) : null;
    if (findings && !findings.success) return invalidScoring;
    if (card.review && card.review.state !== "Review")
      return { error: "Check pending delivery before updating this lead." };
    content = {
      card: savedCard(card),
      progress: tracking.parse({
        ...card,
        ...progress.data,
        ...rankSettings.data,
        ...(findings?.data && JSON.stringify(current) !== JSON.stringify(findings.data) && { findings: findings.data }),
        ...(card.blocked && { next: "" }),
        ...(["Won", "Pass"].includes(progress.data.stage) && { review: undefined }),
      }),
    };
    key = "lead:" + card.id;
  } else if (raw.mode === "profile") {
    const p = profile.safeParse(raw);
    if (
      !p.success ||
      typeof raw.id !== "string" ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(raw.id) ||
      !(await validClient(raw.id))
    )
      return invalid;
    content = p.data;
    key = "client:" + raw.id;
  } else return invalid;
  if (!(await saveRecord(db, session, key, revision, content))) return stale;
  revalidatePath("/organization");
  return { id: key.slice(key.indexOf(":") + 1) };
}

export async function updateLead(id: string, revision: number, command: OutreachInput): Promise<OutreachResult> {
  const session = await getSession();
  if (!session || !(await ownerScope(session))) return { error: "Access unavailable." };
  if (typeof id !== "string" || !Number.isSafeInteger(revision)) return { error: "Invalid lead." };
  const result = await changeLead(await getDb(), session, id, revision, command);
  revalidatePath("/organization");
  return result;
}

export async function importOwnerLeads(data: FormData): Promise<{ error?: string; added?: number; research?: string }> {
  const session = await getSession();
  if (!session || !(await ownerScope(session))) return { error: "Access unavailable." };
  const file = data.get("file");
  if (!(file instanceof File) || file.size > 1_000_000 || !file.name.toLowerCase().endsWith(".json"))
    return { error: "Select a lead JSON file smaller than 1 MB." };
  const raw = await file.text();
  if (raw.trimStart().startsWith("{")) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed.format === "grun-contacts-v1") {
        const stats = await installDecisions(await getDb(), session, parsed.contacts);
        if (!stats) return { error: "Check the contact research file and your access." };
        revalidatePath("/organization");
        return { added: 0, research: stats.matched + " of " + stats.total + " leads matched. " + stats.added +
          " contact records updated. Existing edits, drafts and blocks were preserved." };
      }
    } catch {
      return { error: "Unable to load the contact file. Check its format and try again." };
    }
  }
  const added = await importCards(await getDb(), session, raw);
  if (added === null) return { error: "No leads imported. Check the file format and contact details." };
  revalidatePath("/organization");
  return { added };
}
