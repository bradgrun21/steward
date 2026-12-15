import Link from "next/link";
import { NameplateScan } from "@/components/nameplate-scan";
import { Card, PageHeader } from "@/components/ui";
import { getAsset } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { listMaps } from "@/lib/maps";
import { aiConfigured } from "@/lib/nameplate";
import { locationOptions } from "@/lib/queries";
import { tradesFor } from "@/lib/constants";

export const metadata = { title: "Scan a nameplate" };

export default async function ScanPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { org } = await requireTab("assets");
  const [locations, maps, sp] = await Promise.all([locationOptions(org.id), listMaps(org.id), searchParams]);
  const saved = sp.saved ? await getAsset(org.id, sp.saved) : undefined;
  return (
    <>
      <PageHeader title="Scan a nameplate" back={{ href: "/assets", label: "Assets" }} subtitle="Add equipment from a photo of its data plate." />
      {saved && (
        <p role="status" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900">
          <span>
            Saved {saved.name}. Label code <span className="font-mono">{saved.code}</span>.
          </span>
          <span className="flex gap-4">
            <Link href={`/assets/${saved.id}`} className="underline">Open it</Link>
            <Link href={`/assets/labels?id=${saved.id}`} className="underline">Print its label</Link>
          </span>
        </p>
      )}
      <Card className="p-5">
        {/* keyed on the last save so the form starts clean for the next unit */}
        <NameplateScan trades={tradesFor(org)}
          key={saved?.id ?? "first"}
          locations={locations}
          maps={maps.map(({ id, name, image }) => ({ id, name, image }))}
          lastLocation={saved?.locationId ?? ""}
          ai={aiConfigured()}
        />
      </Card>
    </>
  );
}
