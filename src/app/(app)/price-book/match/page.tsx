import { asc, eq } from "drizzle-orm";
import { PriceMatch } from "@/components/price-match";
import { PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireSiteAdmin } from "@/lib/auth";
import { ASSET_CATEGORIES } from "@/lib/constants";
import { aiConfigured } from "@/lib/nameplate";
import { openLines } from "@/lib/price-book";
import { EXTRA_TRADES } from "@/lib/price-units";

export const metadata = { title: "Match bill lines" };

export default async function MatchPage() {
  const { org, home } = await requireSiteAdmin();
  const owner = home ?? org;
  const db = await getDb();
  const items = await db
    .select({ id: schema.priceItems.id, trade: schema.priceItems.trade, name: schema.priceItems.name, unit: schema.priceItems.unit })
    .from(schema.priceItems)
    .where(eq(schema.priceItems.orgId, owner.id))
    .orderBy(asc(schema.priceItems.name));
  const { lines, total } = await openLines();
  const trades = [...new Set([...items.map((i) => i.trade), ...ASSET_CATEGORIES, ...EXTRA_TRADES])].sort();
  return (
    <>
      <PageHeader
        title="Match bill lines"
        subtitle={`Lines from bills at every client. Add each real price to an item, or set it aside if it isn't worth keeping (tax, trip charges, parts).${
          total > lines.length ? ` Showing the newest ${lines.length} of ${total}.` : ""
        }`}
        back={{ href: "/price-book", label: "Price book" }}
      />
      <PriceMatch lines={lines} items={items} trades={trades} ai={aiConfigured()} />
    </>
  );
}
