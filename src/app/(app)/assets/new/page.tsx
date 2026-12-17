import Link from "next/link";
import { AssetForm } from "@/components/asset-form";
import { NameplateScan } from "@/components/nameplate-scan";
import { Card, PageHeader } from "@/components/ui";
import { getAsset } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { CAPTURE_KINDS } from "@/lib/capture";
import { tradesFor } from "@/lib/constants";
import { listMaps } from "@/lib/maps";
import { aiConfigured } from "@/lib/nameplate";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Add equipment" };

// The one place equipment is added: from a photo of its plate, or typed in.
export default async function AddEquipment({ searchParams }: { searchParams: Promise<{ saved?: string; type?: string; at?: string }> }) {
  const { org } = await requireTab("assets");
  const [locations, maps, sp] = await Promise.all([locationOptions(org.id), listMaps(org.id), searchParams]);
  const saved = sp.saved ? await getAsset(org.id, sp.saved) : undefined;
  const typing = sp.type === "1";
  const at = sp.at && locations.some((l) => l.id === sp.at) ? sp.at : "";
  const quick = CAPTURE_KINDS.filter((k) => k.home === "asset");
  const tab = (on: boolean) => `rounded-full px-3 py-1.5 text-sm font-semibold ${on ? "bg-brand text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`;
  return (
    <>
      <PageHeader title="Add equipment" back={{ href: "/assets", label: "Assets" }} subtitle="Start with a photo of the data plate and Steward fills in what it can. Or type it in." />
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
      <div className="mb-4 flex flex-wrap items-center gap-2" data-add-ways>
        <Link href="/assets/new" className={tab(!typing)} data-way="photo">From a photo</Link>
        <Link href="/assets/new?type=1" className={tab(typing)} data-way="type">Type it in</Link>
        {quick.length > 0 && <span className="ml-2 text-sm text-slate-500">or add a</span>}
        {quick.map((k) => (
          <Link key={k.id} href={`/assets/quick?kind=${k.id}${at ? `&at=${at}` : ""}`} data-quick-add={k.id} className="rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50">
            {k.name}
          </Link>
        ))}
      </div>
      <Card className="p-5">
        {typing ? (
          <AssetForm trades={tradesFor(org)} locations={locations} />
        ) : (
          // keyed on the last save so the form starts clean for the next unit
          <NameplateScan
            trades={tradesFor(org)}
            key={saved?.id ?? "first"}
            locations={locations}
            maps={maps.map(({ id, name, image }) => ({ id, name, image }))}
            lastLocation={saved?.locationId ?? ""}
            ai={aiConfigured()}
          />
        )}
      </Card>
    </>
  );
}
