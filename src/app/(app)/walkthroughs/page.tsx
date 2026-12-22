import { WalkFields, WalkOverview } from "./overview";
import { and, desc, eq, inArray } from "drizzle-orm";
import { startWalkthrough } from "@/app/actions/walkthroughs";
import { ActionForm, Submit } from "@/components/action-form";
import { WalkItem } from "@/components/walk-item";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { listMaps } from "@/lib/maps";
import { locationOptions, teamOptions } from "@/lib/queries";
import { visitOptions } from "@/lib/walkthrough-data";
import { tradesFor } from "@/lib/constants";

export const metadata = { title: "Walkthroughs" };

const { walkthroughs, walkthroughItems } = schema;

export default async function WalkthroughsPage() {
  const { org } = await requireTab("walkthroughs");
  const db = await getDb();
  const [walks, items, locs, team, visits, maps] = await Promise.all([
    db.select().from(walkthroughs).where(and(eq(walkthroughs.orgId, org.id), eq(walkthroughs.kind, "quick"))).orderBy(desc(walkthroughs.createdAt)).limit(100),
    db
      .select({ id: walkthroughItems.id, walkthroughId: walkthroughItems.walkthroughId, action: walkthroughItems.action })
      .from(walkthroughItems)
      .where(eq(walkthroughItems.orgId, org.id)),
    locationOptions(org.id),
    teamOptions(org.id),
    visitOptions(org.id),
    listMaps(org.id),
  ]);
  const sites = locs.filter((l) => !l.parentId);
  const parked = await db
    .select()
    .from(walkthroughItems)
    .where(and(eq(walkthroughItems.orgId, org.id), inArray(walkthroughItems.action, ["wait", "not_yet"])))
    .orderBy(desc(walkthroughItems.decidedAt))
    .limit(100);
  const walkName = new Map(walks.map((w) => [w.id, w.name]));
  const roomLabel = new Map(locs.map((l) => [l.id, l.label]));

  const counts = new Map<string, { count: number; pending: number }>();
  for (const item of items) {
    const totals = counts.get(item.walkthroughId) ?? { count: 0, pending: 0 };
    totals.count++;
    if (!item.action) totals.pending++;
    counts.set(item.walkthroughId, totals);
  }
  const rows = walks.map(w => ({
    id: w.id, name: w.name, date: formatDateTime(w.createdAt, org.timezone),
    finished: w.status === "finished", ...(counts.get(w.id) ?? { count: 0, pending: 0 }),
  }));

  return (
    <>
      <WalkOverview rows={rows}>
        <ActionForm action={startWalkthrough} className="grid gap-4 p-5">
          <WalkFields sites={sites} />
          <Submit>Start walkthrough</Submit>
        </ActionForm>
      </WalkOverview>

      {parked.length > 0 && (
        <section className="mt-8">
          <h2 className="font-semibold text-slate-900">Set aside for later</h2>
          <p className="mb-3 mt-1 text-sm text-slate-500">
            Choose “Decide again” to review an issue you put on hold.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            {parked.map((item, i) => (
              <WalkItem trades={tradesFor(org)}
                key={item.id}
                item={item}
                number={i + 1}
                room={item.locationId ? roomLabel.get(item.locationId) : undefined}
                rooms={locs}
                team={team}
                visits={visits}
                maps={maps}
                walkName={walkName.get(item.walkthroughId)}
              />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
