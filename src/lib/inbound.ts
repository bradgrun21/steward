import { eventsEnabled } from "./events-switch";
import { and, desc, eq, gt, notExists, sql } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { Organization, ReceiptIssue } from "@/db/schema";
import { newToken, plainAddress, tokenFrom, worthKeeping } from "./inbound-mail";
import { removeStored, saveDocumentBuffer } from "./uploads";

// Invoices by email. Each organisation gets its own address; a PDF or picture
// forwarded to it becomes a review draft. Only a person may record a bill.
//
// It is on when RESEND_API_KEY, RESEND_WEBHOOK_SECRET and INBOUND_EMAIL_DOMAIN
// are set.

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

export function withoutDraft(db: DB) {
  const drafts = schema.billDrafts;
  return notExists(db.select({ id: drafts.id }).from(drafts)
    .where(and(eq(drafts.orgId, inboundFiles.orgId), eq(drafts.inboundId, inboundFiles.id))));
}

export async function waitingFiles(orgId: string) {
  const db = await getDb();
  return db
    .select()
    .from(inboundFiles)
    .where(and(eq(inboundFiles.orgId, orgId), eq(inboundFiles.status, "new")))
    // Keep unprocessed files reachable even when most mail already has drafts.
    .orderBy(desc(withoutDraft(db)), desc(inboundFiles.createdAt))
    .limit(200);
}

export async function waitingCount(orgId: string): Promise<number> {
  if (!inboundConfigured()) return 0;
  const db = await getDb();
  const [r] = await db
    .select({ n: sql<number>`count(*)` })
    .from(inboundFiles)
    .where(and(eq(inboundFiles.orgId, orgId), eq(inboundFiles.status, "new"), withoutDraft(db)));
  return Number(r?.n ?? 0);
}

async function api<T>(path: string): Promise<T> {
  const res = await fetch(`${API()}${path}`, { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Mail service unavailable (${res.status})`);
  return (await res.json()) as T;
}

type Received = { text?: string | null; html?: string | null; to?: string[]; received_for?: string[]; cc?: string[] | null; bcc?: string[] | null; from?: string; subject?: string };
type Attachment = { id: string; filename?: string | null; size?: number; content_type?: string; content_disposition?: string | null; download_url?: string };

/**
 * Fetches one received message from the mail service and keeps its PDFs and
 * pictures for the organisation it was addressed to. Returns how many were kept.
 * Safe to run twice for the same message.
 */
export async function takeEmail(emailId: string, expectedOrg?: string): Promise<{ kept: number; reason?: string }> {
  if (!/^[\w-]{6,80}$/.test(emailId)) return { kept: 0, reason: "bad id" };
  const mail = await api<Received>(`/emails/receiving/${emailId}`);
  const domain = process.env.INBOUND_EMAIL_DOMAIN?.trim().toLowerCase();
  if (!domain) return { kept: 0, reason: "missing receiving domain" };
  const addresses = [...mail.received_for ?? [], ...mail.to ?? [], ...mail.cc ?? [], ...mail.bcc ?? []];
  const local = [...new Set(addresses.map(plainAddress).filter(a => a.endsWith("@" + domain)))];
  const recipients = local.filter(a => a.startsWith("events-"));
  if (recipients.length && local.some(a => a.startsWith("bills-"))) return { kept: 0, reason: "mixed destinations" };
  if (recipients.length) {
    if (expectedOrg) return { kept: 0, reason: "recipient changed" };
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
  const token = tokenFrom(addresses, domain);
  if (!token) return { kept: 0, reason: "not one of our addresses" };
  const db = await getDb();
  const [org] = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.billsToken, token));
  if (!org || (expectedOrg && expectedOrg !== org.id)) return { kept: 0, reason: "recipient unavailable" };
  const receipts = schema.invoiceReceipts;
  const receipt = and(eq(receipts.orgId,org.id),eq(receipts.emailId,emailId));
  const sender = plainAddress(mail.from ?? "");
  const subject = (mail.subject ?? "").slice(0,200);
  await db.insert(receipts).values({orgId:org.id,emailId,sender,subject}).onConflictDoNothing();
  const issues: ReceiptIssue[] = [];
  const finish = async () => {
    await db.update(receipts).set({issues,finishedAt:new Date()}).where(receipt);
  };
  // a runaway forwarding rule shouldn't fill the disk
  const [today] = await db
    .select({ n: sql<number>`count(*)` })
    .from(inboundFiles)
    .where(and(eq(inboundFiles.orgId, org.id), gt(inboundFiles.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000))));
  let room = 300 - Number(today?.n ?? 0);
  if (room <= 0) {
    issues.push({filename:"",message:"Daily attachment limit reached. Retry tomorrow.",retry:true});
    await finish();
    return { kept: 0, reason: "too many files today" };
  }
  let list: Attachment[];
  try {
    const response = await api<{ data?: Attachment[] }>(`/emails/receiving/${emailId}/attachments`);
    if (!Array.isArray(response.data)) throw new Error("No attachment list");
    list = response.data;
  } catch (e) {
    issues.push({filename:"",message:"Couldn’t retrieve the attachment list.",retry:true});
    await finish();
    throw e;
  }
  let kept = 0;
  let retry = false;
  const files = list.filter(worthKeeping);
  for (const a of list.filter(a => !worthKeeping(a) && a.content_disposition !== "inline").slice(0,20)) {
    issues.push({filename:(a.filename || "Attachment").slice(0,120),message:"Unsupported file or size. Send a PDF or a clear JPEG, PNG or WebP up to 15 MB.",retry:false});
  }
  if (!files.length && !issues.length) issues.push({filename:"", message:"No invoice attachment found. Forward a PDF or photo.",retry:false});
  if (files.length > 20) issues.push({filename:"", message:"Only the first 20 attachments can be read. Forward the rest separately.", retry:false});
  for (const a of files.slice(0,20)) {
    const filename=(a.filename || "Attachment").slice(0,120);
    const [seen] = await db.select({ id: inboundFiles.id }).from(inboundFiles).where(and(eq(inboundFiles.emailId, emailId), eq(inboundFiles.attachmentId, a.id)));
    if (seen) continue;
    if (room <= 0) {
      issues.push({filename,message:"Daily attachment limit reached. Retry tomorrow.",retry:true});
      continue;
    }
    const url = a.download_url;
    if (!url || !(url.startsWith("https://") || (process.env.RESEND_API_BASE && url.startsWith(API() + "/")))) {
      retry = true;
      issues.push({filename,message:"Attachment download unavailable.",retry:true});
      continue;
    }
    let file;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error("Could not retrieve attachment");
      const buf = Buffer.from(await res.arrayBuffer());
      file = await saveDocumentBuffer(org.id, buf, a.filename || "invoice");
    } catch (e) {
      // Invalid file formats are permanent. A failed download must not lose
      // the rest of this email. Redelivery skips already stored attachments.
      const permanent = e instanceof Error && e.message.startsWith("Files must be ");
      if (!permanent) retry = true;
      issues.push({filename,message:permanent ? e.message : "Attachment download failed. Saved files are safe.",retry:!permanent});
      continue;
    }
    const [added] = await db.insert(inboundFiles)
      .values({ orgId: org.id, emailId, attachmentId: a.id, storedName: file.storedName, filename: file.filename, fromEmail: plainAddress(mail.from ?? "") || null, subject: (mail.subject ?? "").slice(0, 200) || null })
      .onConflictDoNothing()
      .returning({ id: inboundFiles.id });
    if (!added) {
      await removeStored(org.id, file.storedName);
      continue;
    }
    kept++;
    room--;
  }
  await finish();
  if (retry) throw new Error("One or more attachments could not be saved");
  return { kept };
}
