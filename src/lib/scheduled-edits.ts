import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";

const edits = schema.scheduledTextEdits;
type Problem = { ok: false; error: string };
type Edit = { ok: true; id: string; expected: string | null; body: string | null };
type Occurrence = { day: string; via: string[]; sms?: { id: string; custom: string | null } };
const stale: Problem = { ok: false, error: "This text has changed. Refresh the schedule before editing it again." };

export async function readScheduledEdits(orgId: string, ids: string[], db?: DB): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await (db ?? await getDb())
    .select({ id: edits.occurrenceId, body: edits.body })
    .from(edits)
    .where(and(eq(edits.orgId, orgId), inArray(edits.occurrenceId, ids)));
  return new Map(rows.map(({ id, body }) => [id, body]));
}

// The editable portion is plain text. The sender appends any private link.
const control = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const link = /(?:\b(?:https?|ftp|mailto|tel|sms):|www\.|\/\/|\{link\}|\[link\]|[\p{L}\p{N}-]+\.[\p{L}]{2,}|(?:\d{1,3}\.){3}\d{1,3}\b)/iu;

export function validateScheduledEdit(id: unknown, expected: unknown, body: unknown): Edit | Problem {
  if (typeof id !== "string" || !id || id.length > 512 || control.test(id) ||
      (expected !== null && (typeof expected !== "string" || expected.length > 480))) return stale;
  if (body === null) return { ok: true, id, expected, body };
  if (typeof body !== "string" || !body.trim() || body.trim().length > 480) {
    return { ok: false, error: "Enter a message of 1 to 480 characters." };
  }
  if (control.test(body)) return { ok: false, error: "Use one line of plain text without control characters." };
  if (link.test(body.trim().normalize("NFKC").replaceAll("。", "."))) {
    return { ok: false, error: "Remove any links. Steward adds the required link automatically." };
  }
  return { ok: true, id, expected, body: body.trim() };
}

export async function writeScheduledEdit(
  db: DB, orgId: string, editorId: string, messages: readonly Occurrence[], edit: Edit,
): Promise<{ ok: true } | Problem> {
  const { id, expected, body } = edit;
  const message = messages.find(m => m.sms?.id === id);
  if (!message?.sms || !message.via.includes("Text")) {
    return { ok: false, error: "This text is no longer scheduled. Refresh the schedule to see what's available." };
  }
  if (message.sms.custom !== expected) return stale;

  // Check again in the write itself. Another admin may have saved or reset
  // this occurrence since the server loaded its preview.
  const fields = { orgId, occurrenceId: id, day: message.day, editorId };
  const returning = { id: edits.occurrenceId };
  if (expected === null) {
    if (body === null) return { ok: true };
    const rows = await db.insert(edits).values({ ...fields, body })
      .onConflictDoNothing().returning(returning);
    return rows.length ? { ok: true } : stale;
  }
  const current = and(eq(edits.orgId, orgId), eq(edits.occurrenceId, id), eq(edits.body, expected));
  const rows = body === null
    ? await db.delete(edits).where(current).returning(returning)
    : await db.update(edits).set({ body, editorId, updatedAt: new Date() }).where(current).returning(returning);
  return rows.length ? { ok: true } : stale;
}
