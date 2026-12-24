import { clientSession } from "@/lib/auth";
import { clientJob } from "@/lib/client-view";
import { fileResponse, readPhoto } from "@/lib/uploads";

// Only pictures on a job this client can open, never any other stored file.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; name: string }> }) {
  const session = await clientSession();
  if (!session) return new Response("Not signed in", { status: 401 });
  const { id, name } = await params;
  const job = await clientJob(session.org.id, id);
  const photo = job?.photos.includes(name) ? await readPhoto(session.org.id, name) : null;
  return photo ? fileResponse(photo, name) : new Response("Not found", { status: 404 });
}
