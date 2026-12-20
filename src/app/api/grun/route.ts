import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";

const field = (limit: number) => z.string().trim().min(1).max(limit).regex(/^[^\r\n\u0000]+$/);
const input = z.strictObject({
  requestId: z.uuid(),
  name: field(80),
  email: z.email().max(160),
  company: field(100),
  preferred: field(80),
  brief: z.string().max(2000).refine((v) => !v.includes("\0")),
  website: z.literal("").optional(),
});
const metric = z.strictObject({
  event: z.enum(["visit", "main", "founder", "film_complete", "scenario", "food", "commercial",
    "campus", "report", "compare", "assessment", "review", "email_open"]),
});
const maxBytes = 12_288;

// Lightweight per-process load guard. No IP, visitor identifier or message in the counters.
let minute = 0, events = 0, inquiries = 0;
function limited(event: boolean) {
  const now = Math.floor(Date.now() / 60_000);
  if (now !== minute) {
    minute = now;
    events = inquiries = 0;
  }
  return event ? ++events > 600 : ++inquiries > 30;
}

function config(req: Request) {
  const origin = process.env.GRUN_SITE_ORIGIN;
  const id = process.env.GRUN_INTAKE_ORG;
  if (!origin?.startsWith("https://") || origin !== req.headers.get("origin") || !z.uuid().safeParse(id).success) return;
  return { id: id!, headers: {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
    Vary: "Origin",
  }};
}
export function OPTIONS(req: Request) {
  const c = config(req);
  return new Response(null, { status: c ? 204 : 403, headers: c?.headers });
}

async function readBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "", size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return JSON.parse(body + decoder.decode());
    size += value.byteLength;
    if (size > maxBytes) { await reader.cancel(); return; }
    body += decoder.decode(value, { stream: true });
  }
}

// Intentionally public, write-only. The visitor never chooses the tenant or triggers outbound messages.
export async function POST(req: Request) {
  const c = config(req);
  if (!c) return new Response(null, { status: 403 });
  const { headers, id: orgId } = c;
  const fail = (status: number) => new Response(null, { status, headers });
  if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return fail(415);
  if (Number(req.headers.get("content-length")) > maxBytes) return fail(413);
  const body: unknown = await readBody(req).catch(() => undefined);
  const stat = metric.safeParse(body);
  const lead = input.safeParse(body);
  if (!stat.success && !lead.success) return fail(400);
  if (limited(stat.success)) return fail(429);
  const { organizations, websiteLeads, websiteStats } = schema;
  try {
    const db = await getDb();
    const [owner] = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!owner) return fail(503);
    if (stat.success) {
      const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Chicago" }).format(new Date());
      await db.insert(websiteStats).values({ orgId, day, event: stat.data.event }).onConflictDoUpdate({
        target: [websiteStats.orgId, websiteStats.day, websiteStats.event],
        set: { count: sql`${websiteStats.count} + 1` },
      });
      return new Response(null, { status: 204, headers });
    }
    if (!lead.success) return fail(400);
    const { requestId, name, company, email, preferred, brief } = lead.data;
    await db.insert(websiteLeads).values({ orgId, requestId, name, company, email, preferred, brief })
      .onConflictDoNothing({ target: [websiteLeads.orgId, websiteLeads.requestId] });
    return Response.json({ received: true }, { status: 200, headers });
  } catch {
    // No request body in application logs.
    return fail(503);
  }
}
