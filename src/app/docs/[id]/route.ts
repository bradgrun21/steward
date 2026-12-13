import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { isUuid } from "@/lib/asset-lookup";
import { getSession } from "@/lib/auth";
import { fileResponse, readDocument } from "@/lib/uploads";

// Documents are private to the organisation that owns them.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return new Response("Not signed in", { status: 401 });
  const { id } = await params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  const db = await getDb();
  const [doc] = await db
    .select()
    .from(schema.documents)
    .where(and(eq(schema.documents.id, id), eq(schema.documents.orgId, session.org.id)));
  const file = doc && (await readDocument(session.org.id, doc.storedName));
  if (!file) return new Response("Not found", { status: 404 });
  return fileResponse(file, doc.filename);
}
