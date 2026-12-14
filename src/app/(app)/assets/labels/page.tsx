import { and, asc, eq } from "drizzle-orm";
import QRCode from "qrcode";
import { PrintButton } from "@/components/print-button";
import { Empty, PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { isUuid } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "QR labels" };

const { assets } = schema;

export default async function LabelsPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { org } = await requireTab("assets");
  const { id } = await searchParams;
  const db = await getDb();
  const rows = await db
    .select()
    .from(assets)
    .where(and(eq(assets.orgId, org.id), eq(assets.status, "active"), id && isUuid(id) ? eq(assets.id, id) : undefined))
    .orderBy(asc(assets.name));
  const base = await baseUrl();
  const locs = new Map((await locationOptions(org.id)).map((l) => [l.id, l.label]));
  const labels = await Promise.all(
    rows.map(async (a) => ({ a, qr: await QRCode.toDataURL(`${base}/a/${a.code}`, { margin: 1, width: 240 }) })),
  );

  return (
    <>
      <PageHeader
        title="QR labels"
        subtitle="Print on sticker paper or plain paper and laminate. Each code opens the report form for that asset."
        back={{ href: "/assets", label: "Assets" }}
        action={labels.length ? <PrintButton /> : undefined}
      />
      {labels.length === 0 ? (
        <Empty title="No assets to label yet" />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 print:grid-cols-3 print:gap-2">
          {labels.map(({ a, qr }) => (
            <div key={a.id} className="flex break-inside-avoid items-center gap-3 rounded-lg border border-slate-300 bg-white p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt="" width={84} height={84} className="shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-bold leading-tight text-slate-900">{a.name}</p>
                {a.locationId && <p className="mt-0.5 truncate text-xs text-slate-600">{locs.get(a.locationId)}</p>}
                <p className="mt-1 font-mono text-xs tracking-widest text-slate-700">{a.code}</p>
                <p className="mt-1 text-[10px] leading-tight text-slate-500">Problem? Scan to report it.</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
