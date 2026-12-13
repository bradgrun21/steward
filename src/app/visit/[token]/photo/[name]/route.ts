import { readPhoto } from "@/lib/uploads";
import { loadVisit, vendorByListToken } from "@/lib/visit";

// A vendor may see only the pictures on their own visit list: the maps their
// work is pinned on, and the photos of their open jobs and items.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string; name: string }> }) {
  const { token, name } = await params;
  const row = await vendorByListToken(token);
  if (!row) return new Response("Not found", { status: 404 });
  const visit = await loadVisit(row.vendor);
  if (!visit.photos.has(name)) return new Response("Not found", { status: 404 });
  const photo = await readPhoto(row.vendor.orgId, name);
  if (!photo) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(photo.data), {
    headers: { "Content-Type": photo.mime, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" },
  });
}
