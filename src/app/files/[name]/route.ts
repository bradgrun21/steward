import { getSession } from "@/lib/auth";
import { readPhoto } from "@/lib/uploads";

// Photos are private to the organisation that owns them.
export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const session = await getSession();
  if (!session) return new Response("Not signed in", { status: 401 });
  const photo = await readPhoto(session.org.id, (await params).name);
  if (!photo) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(photo.data), {
    headers: {
      "Content-Type": photo.mime,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
