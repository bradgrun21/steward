import Link from "next/link";
import { and, desc, eq, inArray } from "drizzle-orm";
import { startWalkthrough } from "@/app/actions/walkthroughs";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Empty, Field, PageHeader, Tag, inputClass } from "@/components/ui";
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

  return (
    <>
      <PageHeader title="Walkthroughs" subtitle="Walk a building, snap everything that needs attention, then decide what happens to each item." />
      <Card className="mb-6 p-5">
        <h2 className="mb-3 font-semibold text-slate-900">Start a walkthrough</h2>
        <ActionForm action={startWalkthrough} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field label="Building">
            <select name="siteId" defaultValue={sites.length === 1 ? sites[0].id : ""} className={inputClass}>
              <option value="">All / not set</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Name (optional)">
            <input name="name" maxLength={120} placeholder="Building and today's date" className={inputClass} />
          </Field>
          <Submit className="!py-3 sm:!py-2.5">Start</Submit>
        </ActionForm>
      </Card>

      {walks.length === 0 ? (
        <Empty title="No walkthroughs yet">Start one above. It works best from your phone.</Empty>
      ) : (
        <Card className="divide-y divide-slate-100 overflow-hidden">
          {walks.map((w) => {
            const mine = items.filter((i) => i.walkthroughId === w.id);
            const todo = mine.filter((i) => !i.action).length;
            return (
              <Link key={w.id} href={`/walkthroughs/${w.id}`} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-slate-50">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-slate-900">{w.name}</p>
                  <p className="truncate text-sm text-slate-500">
                    {formatDateTime(w.createdAt, org.timezone)} · {mine.length} item{mine.length === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  {todo > 0 ? (
                    <span className="inline-flex whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                      {todo} to decide
                    </span>
                  ) : w.status === "finished" ? (
                    <Tag>Finished</Tag>
                  ) : (
                    <Tag>In progress</Tag>
                  )}
                </div>
              </Link>
            );
          })}
        </Card>
      )}

      {parked.length > 0 && (
        <section className="mt-8">
          <h2 className="font-semibold text-slate-900">Waiting and not yet</h2>
          <p className="mb-3 mt-1 text-sm text-slate-500">
            Items from every walkthrough that were set aside. Tap “Decide again” when it&apos;s time to act on one.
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
