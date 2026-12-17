import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { loadDay } from "@/lib/cleaning";
import { readPhoto } from "@/lib/uploads";

// The cleaning vendor's link may show the organisation's map pictures and nothing else.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string; name: string }> }) {
  const { token, name } = await params;
  const found = await loadDay(token);
  if (!found) return new Response("Not found", { status: 404 });
  const db = await getDb();
  const [map] = await db.select({ id: schema.siteMaps.id }).from(schema.siteMaps).where(and(eq(schema.siteMaps.orgId, found.org.id), eq(schema.siteMaps.image, name)));
  const photo = map ? await readPhoto(found.org.id, name) : null;
  if (!photo) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(photo.data), {
    headers: { "Content-Type": photo.mime, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" },
  });
}
