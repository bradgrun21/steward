import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { fileResponse, readDocument } from "@/lib/uploads";

/** Opens a file that came in by email and hasn't been recorded yet. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { org } = await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const db = await getDb();
  const [f] = await db
    .select()
    .from(schema.inboundFiles)
    .where(and(eq(schema.inboundFiles.id, id), eq(schema.inboundFiles.orgId, org.id)));
  const file = f && (await readDocument(org.id, f.storedName));
  if (!file) return new Response("Not found", { status: 404 });
  return fileResponse(file, f.filename);
}
