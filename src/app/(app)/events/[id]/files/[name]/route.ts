import { eventsEnabled } from "@/lib/events-switch";
import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { fileResponse, readDocument } from "@/lib/uploads";

export async function GET(_: Request, { params }: { params: Promise<{ id: string; name: string }> }) {
  const missing = () => new Response(null, { status: 404 });
  if (!eventsEnabled) return missing();
  const { org } = await requireTab("calendar");
  const { id, name } = await params;
  if (!z.uuid().safeParse(id).success) return missing();
  const db = await getDb();
  const p = schema.eventPlans;
  const [plan] = await db.select().from(p).where(and(eq(p.orgId, org.id), eq(p.id, id)));
  const entry = plan?.details.files?.find(f => f.storedName === name);
  if (!entry) return missing();
  const file = await readDocument(org.id, name);
  return file ? fileResponse(file, entry.filename) : missing();
}
