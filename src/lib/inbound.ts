import { eventsEnabled } from "./events-switch";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization } from "@/db/schema";
import { newToken, plainAddress, tokenFrom, worthKeeping } from "./inbound-mail";
import { saveDocumentBuffer } from "./uploads";

// Invoices by email. Each organisation gets its own address; a PDF or picture
// forwarded to it waits on the Upload invoices screen to be checked, exactly
// like a file chosen there. Nothing is recorded until a person saves it.
//
// It is on when RESEND_API_KEY, RESEND_WEBHOOK_SECRET and INBOUND_EMAIL_DOMAIN
// are set. Without them the screens simply don't mention it.

const { organizations, inboundFiles } = schema;
const API = () => process.env.RESEND_API_BASE ?? "https://api.resend.com";

export function inboundConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_WEBHOOK_SECRET && process.env.INBOUND_EMAIL_DOMAIN);
}

/** The address this organisation forwards invoices to, made the first time it's asked for. */
export async function billsAddress(org: Organization): Promise<string | null> {
  if (!inboundConfigured()) return null;
  let token = org.billsToken;
  if (!token) {
    const db = await getDb();
    token = newToken();
    await db.update(organizations).set({ billsToken: token }).where(and(eq(organizations.id, org.id), sql`${organizations.billsToken} is null`));
    const [now] = await db.select({ t: organizations.billsToken }).from(organizations).where(eq(organizations.id, org.id));
    token = now?.t ?? token;
  }
  return `bills-${token}@${process.env.INBOUND_EMAIL_DOMAIN}`;
}

export async function eventsAddress(org: Organization): Promise<string | null> {
  if (!eventsEnabled) return null;
  if (!inboundConfigured()) return null;
  let token = org.eventsToken;
  if (!token) {
    const db = await getDb();
    token = newToken();
    await db.update(organizations).set({ eventsToken: token }).where(and(eq(organizations.id, org.id), sql`${organizations.eventsToken} is null`));
    const [now] = await db.select({ t: organizations.eventsToken }).from(organizations).where(eq(organizations.id, org.id));
    token = now?.t ?? token;
  }
  return `events-${token}@${process.env.INBOUND_EMAIL_DOMAIN}`;
}

export async function waitingFiles(orgId: string) {
  const db = await getDb();
  return db
    .select()
    .from(inboundFiles)
    .where(and(eq(inboundFiles.orgId, orgId), eq(inboundFiles.status, "new")))
    .orderBy(desc(inboundFiles.createdAt))
    .limit(200);
}

export async function waitingCount(orgId: string): Promise<number> {
  if (!inboundConfigured()) return 0;
  const db = await getDb();
  const [r] = await db
    .select({ n: sql<number>`count(*)` })
    .from(inboundFiles)
    .where(and(eq(inboundFiles.orgId, orgId), eq(inboundFiles.status, "new")));
  return Number(r?.n ?? 0);
}

async function api<T>(path: string): Promise<T | null> {
  const res = await fetch(`${API()}${path}`, { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    console.error("Incoming email: mail service said", res.status, path);
    return null;
  }
  return (await res.json()) as T;
}

type Received = { text?: string | null; html?: string | null; to?: string[]; received_for?: string[]; cc?: string[] | null; bcc?: string[] | null; from?: string; subject?: string };
type Attachment = { id: string; filename?: string | null; size?: number; content_type?: string; content_disposition?: string | null; download_url?: string };

/**
 * Fetches one received message from the mail service and keeps its PDFs and
 * pictures for the organisation it was addressed to. Returns how many were kept.
 * Safe to run twice for the same message.
 */
export async function takeEmail(emailId: string): Promise<{ kept: number; reason?: string }> {
  if (!/^[\w-]{6,80}$/.test(emailId)) return { kept: 0, reason: "bad id" };
  const mail = await api<Received>(`/emails/receiving/${emailId}`);
  if (!mail) return { kept: 0, reason: "message not found" };
  const addresses = mail.received_for?.length ? mail.received_for : [...mail.to ?? [], ...mail.cc ?? [], ...mail.bcc ?? []];
  const recipients = [...new Set(addresses.map(plainAddress).filter(a=>a.startsWith("events-") && a.endsWith("@"+process.env.INBOUND_EMAIL_DOMAIN?.toLowerCase())))];
  if (recipients.length) {
    if (!eventsEnabled) return { kept: 0, reason: "events paused" };
    const token = /^events-([a-z0-9]{12})@/.exec(recipients[0])?.[1];
    if (!token || recipients.length !== 1) return { kept:0 };
    const db=await getDb(), m=schema.eventMessages;
    const [org]=await db.select({id:organizations.id}).from(organizations).where(eq(organizations.eventsToken,token));
    if (!org || await db.$count(m,and(eq(m.orgId,org.id),gt(m.createdAt,new Date(Date.now()-86400000))))>=300) return {kept:0};
    const body=mail.text?.trim() || (mail.html??"").slice(0,100000).replace(/<[^>]*>/g," ").replace(/&nbsp;/gi," ").replace(/\s+/g," ").trim();
    const rows=await db.insert(m).values({orgId:org.id,kind:"email",source:"email-"+emailId,sender:plainAddress(mail.from??""),subject:mail.subject?.slice(0,250)||"Forwarded email",body:body.slice(0,12000)}).onConflictDoNothing().returning({id:m.id});
    return {kept:rows.length};
  }
  const token = tokenFrom([...(mail.received_for ?? []), ...(mail.to ?? []), ...(mail.cc ?? []), ...(mail.bcc ?? [])]);
  if (!token) return { kept: 0, reason: "not one of our addresses" };
  const db = await getDb();
  const [org] = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.billsToken, token));
  if (!org) return { kept: 0, reason: "no organisation has that address" };
  // a runaway forwarding rule shouldn't fill the disk
  const [today] = await db
    .select({ n: sql<number>`count(*)` })
    .from(inboundFiles)
    .where(and(eq(inboundFiles.orgId, org.id), gt(inboundFiles.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000))));
  let room = 300 - Number(today?.n ?? 0);
  if (room <= 0) return { kept: 0, reason: "too many files today" };
  const list = await api<{ data?: Attachment[] }>(`/emails/receiving/${emailId}/attachments`);
  let kept = 0;
  for (const a of (list?.data ?? []).filter(worthKeeping).slice(0, 20)) {
    if (room <= 0) break;
    if (!a.download_url?.startsWith("https://") && !(process.env.RESEND_API_BASE && a.download_url?.startsWith(process.env.RESEND_API_BASE))) continue;
    const [seen] = await db.select({ id: inboundFiles.id }).from(inboundFiles).where(and(eq(inboundFiles.emailId, emailId), eq(inboundFiles.attachmentId, a.id)));
    if (seen) continue;
    try {
      const res = await fetch(a.download_url!, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      const file = await saveDocumentBuffer(org.id, buf, a.filename || "invoice");
      await db
        .insert(inboundFiles)
        .values({ orgId: org.id, emailId, attachmentId: a.id, storedName: file.storedName, filename: file.filename, fromEmail: plainAddress(mail.from ?? "") || null, subject: (mail.subject ?? "").slice(0, 200) || null })
        .onConflictDoNothing();
      kept++;
      room--;
    } catch (e) {
      // not a PDF or picture after all, or the download failed
      console.error("Incoming email: attachment skipped", (e as Error).message);
    }
  }
  return { kept };
}
