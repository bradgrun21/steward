import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { fileResponse, readDocument } from "@/lib/uploads";

/** Opens the file behind an invoice that has been uploaded but not recorded yet. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { org } = await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const db = await getDb();
  const [d] = await db
    .select()
    .from(schema.billDrafts)
    .where(and(eq(schema.billDrafts.id, id), eq(schema.billDrafts.orgId, org.id)));
  const file = d && (await readDocument(org.id, d.storedName));
  if (!file) return new Response("Not found", { status: 404 });
  return fileResponse(file, d.filename);
}
