import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { Card, Empty, PageHeader, Tag, buttonClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";

export const metadata = { title: "Vendors" };

export default async function VendorsPage() {
  const { org, user } = await requireTab("vendors");
  const db = await getDb();
  const rows = await db.select().from(schema.vendors).where(eq(schema.vendors.orgId, org.id)).orderBy(asc(schema.vendors.name));
  return (
    <>
      <PageHeader
        title="Vendors"
        subtitle="The contractors who do the work. Work orders are routed to them by trade and site."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/vendors/new" className={buttonClass}>Add vendor</Link>
            {user.role === "admin" && <Link href="/vendors/import" className={secondaryButtonClass}>Import from a spreadsheet</Link>}
          </div>
        }
      />
      {rows.length === 0 ? (
        <Empty title="No vendors yet">Add your HVAC, plumbing, electrical and refrigeration contractors first.</Empty>
      ) : (
        <Card className="divide-y divide-slate-100 overflow-hidden">
          {rows.map((v) => (
            <Link key={v.id} href={`/vendors/${v.id}`} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-slate-50">
              <div className="min-w-0">
                <p className={`truncate font-semibold ${v.active ? "text-slate-900" : "text-slate-400 line-through"}`}>{v.name}</p>
                <p className="truncate text-sm text-slate-500">{v.trades.join(", ")}</p>
                <p className="truncate text-sm text-slate-500">{[v.contactName, v.phone, v.email].filter(Boolean).join(" · ")}</p>
              </div>
              <div className="flex shrink-0 gap-1">
                {v.preferred && <Tag>Preferred</Tag>}
                {!v.email && v.active && <Tag>No email</Tag>}
              </div>
            </Link>
          ))}
        </Card>
      )}
    </>
  );
}
