import Link from "next/link";
import { notFound } from "next/navigation";
import { CaptureForm } from "@/components/capture-form";
import { Card, PageHeader } from "@/components/ui";
import { isUuid } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { CAPTURE_KINDS, captureKind } from "@/lib/capture";
import { listMaps } from "@/lib/maps";
import { aiConfigured } from "@/lib/nameplate";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Add to location" };

export default async function AddNote({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ kind?: string; saved?: string }> }) {
  const { org } = await requireTab("locations", "assets");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!isUuid(id)) notFound();
  const locations = await locationOptions(org.id);
  const here = locations.find((l) => l.id === id);
  if (!here) notFound();
  const kind = captureKind(sp.kind);
  const choices = CAPTURE_KINDS.filter((k) => k.home === "location");
  return (
    <>
      <PageHeader title={kind?.home === "location" ? `Add ${kind.name.toLowerCase()}` : "Add to this location"} subtitle={here.label} back={{ href: `/locations/${here.id}`, label: here.name }} />
      {sp.saved && (
        <p role="status" data-saved className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800">
          Saved. Add the next one.
        </p>
      )}
      <Card className="p-5">
        {kind?.home === "location" ? (
          <CaptureForm key={sp.saved ?? "new"} kindId={kind.id} locations={locations} maps={kind.pin ? await listMaps(org.id) : []} ai={aiConfigured()} at={here.id} />
        ) : (
          <ul className="space-y-2">
            {choices.map((k) => (
              <li key={k.id}>
                <Link href={`/locations/${here.id}/add?kind=${k.id}`} className="font-medium text-brand hover:underline">
                  {k.name}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
