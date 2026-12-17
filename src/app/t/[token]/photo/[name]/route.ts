import { loadTechJob } from "@/lib/job-techs";
import { readPhoto } from "@/lib/uploads";

// A technician may see only the photos attached to the one job their link is for.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string; name: string }> }) {
  const { token, name } = await params;
  const job = await loadTechJob(token);
  if (!job || !(job.wo.photos.includes(name) || job.focus.some((f) => f.photos.includes(name)))) return new Response("Not found", { status: 404 });
  const photo = await readPhoto(job.wo.orgId, name);
  if (!photo) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(photo.data), {
    headers: { "Content-Type": photo.mime, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" },
  });
}
