import { clientSession } from "@/lib/auth";
import { fileResponse, readPhoto } from "@/lib/uploads";

/** The picture beside the organisation's name. */
export async function GET() {
  const session = await clientSession();
  if (!session) return new Response("Not signed in", { status: 401 });
  const photo = session.org.coverPhoto ? await readPhoto(session.org.id, session.org.coverPhoto) : null;
  return photo ? fileResponse(photo, "cover") : new Response("Not found", { status: 404 });
}
