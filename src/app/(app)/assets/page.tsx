import Link from "next/link";
import { and, asc, eq, ilike, or } from "drizzle-orm";
import { Card, Empty, PageHeader, Tag, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Assets" };

const { assets } = schema;

export default async function AssetsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { org } = await requireTab("assets");
  const q = ((await searchParams).q ?? "").trim().slice(0, 100);
  const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
  const db = await getDb();
  const [rows, locs] = await Promise.all([
    db
      .select()
      .from(assets)
      .where(
        and(
          eq(assets.orgId, org.id),
          q
            ? or(ilike(assets.name, like), ilike(assets.category, like), ilike(assets.model, like), ilike(assets.code, like))
            : undefined,
        ),
      )
      .orderBy(asc(assets.category), asc(assets.name)),
    locationOptions(org.id),
  ]);
  const loc = new Map(locs.map((l) => [l.id, l.label]));
  const groups = new Map<string, typeof rows>();
  for (const a of rows) groups.set(a.category, [...(groups.get(a.category) ?? []), a]);

  return (
    <>
      <PageHeader
        title="Assets"
        subtitle={`${rows.length} ${rows.length === 1 ? "item" : "items"}`}
        action={
          <>
            <Link href="/assets/labels" className={secondaryButtonClass}>Print QR labels</Link>
            <Link href="/assets/new" className={secondaryButtonClass}>Add asset</Link>
            <Link href="/assets/scan" className={buttonClass}>Scan a nameplate</Link>
          </>
        }
      />
      <form className="mb-4" role="search">
        <input name="q" defaultValue={q} placeholder="Search by name, category, model or label code" aria-label="Search assets" className={inputClass} />
      </form>
      {rows.length === 0 ? (
        <Empty title={q ? "No matches" : "No assets yet"}>
          {q ? "Try a different search." : "Start with the expensive things: HVAC units, water heaters, the roof, AV gear."}
        </Empty>
      ) : (
        <div className="space-y-5">
          {[...groups].map(([category, items]) => (
            <section key={category}>
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{category}</h2>
              <Card className="divide-y divide-slate-100 overflow-hidden">
                {items.map((a) => (
                  <Link key={a.id} href={`/assets/${a.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900">{a.name}</p>
                      <p className="truncate text-sm text-slate-500">
                        {[a.locationId ? loc.get(a.locationId) : null, [a.manufacturer, a.model].filter(Boolean).join(" ")]
                          .filter(Boolean)
                          .join(" · ") || "No location set"}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {a.status === "retired" && <Tag>Retired</Tag>}
                      <span className="font-mono text-xs text-slate-400">{a.code}</span>
                    </div>
                  </Link>
                ))}
              </Card>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
