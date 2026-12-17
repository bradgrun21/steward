import Link from "next/link";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { CaptureForm } from "@/components/capture-form";
import { Card, PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { getAsset } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { captureKind } from "@/lib/capture";
import { listMaps } from "@/lib/maps";
import { aiConfigured } from "@/lib/nameplate";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Add from a photo" };

export default async function QuickAsset({ searchParams }: { searchParams: Promise<{ kind?: string; at?: string; saved?: string }> }) {
  const { org } = await requireTab("assets");
  const sp = await searchParams;
  const kind = captureKind(sp.kind);
  if (!kind || kind.home !== "asset") redirect("/assets");
  const [locations, maps, saved] = await Promise.all([locationOptions(org.id), listMaps(org.id), sp.saved ? getAsset(org.id, sp.saved) : null]);
  const db = await getDb();
  // the yearly service is shared by every extinguisher, so it's only offered until it exists
  const yearly =
    kind.id === "extinguisher"
      ? (await db.select({ id: schema.pmTasks.id }).from(schema.pmTasks).where(and(eq(schema.pmTasks.orgId, org.id), eq(schema.pmTasks.title, "Fire extinguisher annual service"))).limit(1)).length > 0
      : true;
  return (
    <>
      <PageHeader title={`Add a ${kind.name.toLowerCase()}`} subtitle="It's kept with your assets, so it gets a QR label, a spot on the map and its own history." back={{ href: `/assets?kind=${kind.id}`, label: "Assets" }} />
      {saved && (
        <p role="status" data-saved className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800">
          Saved{" "}
          <Link href={`/assets/${saved.id}`} className="underline">
            {saved.name}
          </Link>
          . Add the next one.
        </p>
      )}
      <Card className="p-5">
        <CaptureForm
          key={sp.saved ?? "new"}
          kindId={kind.id}
          locations={locations}
          maps={maps}
          ai={aiConfigured()}
          at={sp.at && locations.some((l) => l.id === sp.at) ? sp.at : ""}
          extra={
            !yearly && (
              <label className="flex items-start gap-2 rounded-lg border border-slate-200 p-3 text-sm text-slate-700">
                <input type="checkbox" name="yearly" defaultChecked className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                <span>
                  <span className="font-medium text-slate-900">Set up the yearly extinguisher service as a required inspection.</span> One recurring task covers every extinguisher, due a year after this tag was last punched. You can change it under Recurring work.
                </span>
              </label>
            )
          }
        />
      </Card>
    </>
  );
}
