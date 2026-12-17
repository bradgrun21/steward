import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { isUuid } from "@/lib/asset-lookup";
import { getSession } from "@/lib/auth";
import { fileResponse, readDocument } from "@/lib/uploads";

// A project's files are private to the organisation, and to people who can see its money screens.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  const session = await getSession();
  if (!session) return new Response("Not signed in", { status: 401 });
  if (session.hidden.includes("capital")) return new Response("Not found", { status: 404 });
  const { id, docId } = await params;
  if (!isUuid(id) || !isUuid(docId)) return new Response("Not found", { status: 404 });
  const db = await getDb();
  const [doc] = await db
    .select()
    .from(schema.projectDocs)
    .where(and(eq(schema.projectDocs.id, docId), eq(schema.projectDocs.projectId, id), eq(schema.projectDocs.orgId, session.org.id)));
  const file = doc?.storedName ? await readDocument(session.org.id, doc.storedName) : null;
  if (!file) return new Response("Not found", { status: 404 });
  return fileResponse(file, doc.filename ?? "file");
}
