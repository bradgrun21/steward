import { requireTab } from "@/lib/auth";
import { getAsset } from "@/lib/asset-lookup";
import { readDocument, fileResponse } from "@/lib/uploads";

export async function GET(_: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const { org } = await requireTab("assets");
  const { id, file } = await params;
  const asset = await getAsset(org.id, id);
  const doc = asset?.appliedResearch.some((a) => a.pdf === file) && (await readDocument(org.id, file));
  return doc ? fileResponse(doc, "manual.pdf") : new Response("Manual unavailable", { status: 404 });
}
