import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatDateTime } from "./dates";

export type IntakeEntry = {
  id: string;
  filename: string;
  sender: string;
  received: string;
  detail: string;
  status:
    | "Received"
    | "Processing"
    | "Ready for review"
    | "Needs manual entry"
    | "Failed"
    | "Recorded"
    | "Quote filed"
    | "Discarded"
    | "Reviewed";
  retry?: "file" | "email";
  draft?: string;
};
export type Activity = { entries: IntakeEntry[]; version: string; incoming: number };

export async function invoiceActivity(orgId: string, zone: string): Promise<Activity> {
  const db = await getDb();
  const { invoiceReceipts: r, inboundFiles: f, billDrafts: d } = schema;
  const [receipts, files, drafts] = await Promise.all([
    db
      .select()
      .from(r)
      .where(and(eq(r.orgId, orgId), sql`(${r.finishedAt} is null or jsonb_array_length(${r.issues})>0)`))
      .orderBy(desc(r.createdAt))
      .limit(12),
    db.select().from(f).where(eq(f.orgId, orgId)).orderBy(desc(f.createdAt)).limit(30),
    db
      .select({
        id: d.id,
        source: d.inboundId,
        revision: d.revision,
        manual: sql<boolean>`${d.message} is not null and ${d.row}->>'kind' = 'unknown'`,
      })
      .from(d)
      .where(eq(d.orgId, orgId))
      .orderBy(desc(d.createdAt), d.id)
      .limit(300),
  ]);
  const entries: { time: number; row: IntakeEntry }[] = [];
  for (const m of receipts) {
    const stale = !m.finishedAt && Date.now() - m.createdAt.getTime() >= 120_000;
    const issues = m.issues.length
      ? m.issues
      : [
          {
            filename: "",
            message: stale ? "Download interrupted. Retry this email." : "Retrieving attachments…",
            retry: stale,
          },
        ];
    for (const issue of issues)
      entries.push({
        time: m.createdAt.getTime(),
        row: {
          id: m.id,
          filename: issue.filename || m.subject || "Forwarded email",
          sender: m.sender,
          received: formatDateTime(m.createdAt, zone),
          detail: issue.message,
          status: m.issues.length || stale ? "Failed" : "Received",
          retry: issue.retry ? "email" : undefined,
        },
      });
  }
  for (const file of files) {
    const pending = drafts.filter((d) => d.source === file.id);
    const total = Math.max(file.draftCount, pending.length);
    const progress = total > 1 ? `${total - pending.length} of ${total} reviewed` : "";
    const failed = !!file.readError || (!!file.readingAt && Date.now() - file.readingAt.getTime() > 600_000);
    const status: IntakeEntry["status"] = pending.length
      ? pending.some((d) => d.manual)
        ? "Needs manual entry"
        : "Ready for review"
      : file.status === "used" || file.status === "filed"
        ? total !== 1 || file.recordedCount !== 1
          ? "Reviewed"
          : file.status === "filed"
            ? "Quote filed"
            : "Recorded"
        : file.status === "discarded"
          ? "Discarded"
          : failed
            ? "Failed"
            : file.readingAt
              ? "Processing"
              : file.readyAt
                ? "Ready for review"
                : "Received";
    const seconds = file.readyAt
      ? Math.max(1, Math.round((file.readyAt.getTime() - file.createdAt.getTime()) / 1000))
      : 0;
    entries.push({
      time: file.createdAt.getTime(),
      row: {
        id: file.id,
        filename: file.filename,
        sender: file.fromEmail ?? "",
        received: formatDateTime(file.createdAt, zone),
        detail: failed
          ? file.readError || "Reader interrupted. Retry this file."
          : [progress, seconds && pending.length ? `Read in ${seconds}s` : "", file.subject]
              .filter(Boolean)
              .join(" · "),
        draft: pending[0]?.id,
        status,
        retry: status === "Failed" ? "file" : undefined,
      },
    });
  }
  return {
    entries: entries.sort((a, b) => b.time - a.time).map((e) => e.row),
    version: drafts.map((d) => d.id + "." + d.revision).join("|"),
    incoming: files.filter((f) => f.status === "new" && !f.readyAt && !drafts.some((d) => d.source === f.id)).length,
  };
}
