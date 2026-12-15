import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { LooseEndRow } from "@/components/loose-end";
import { Card, Empty, PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireSiteAdmin } from "@/lib/auth";
import { checklist, looseEnds, sectionName, type Answer } from "@/lib/checklist";

export const metadata = { title: "To find out later" };

const { walkthroughs, walkAnswers, locations } = schema;

// Everything marked "Later" on a walk, to answer from the desk.
export default async function LooseEndsPage({ params }: { params: Promise<{ id: string }> }) {
  const { org } = await requireSiteAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = await getDb();
  const [walk] = await db
    .select()
    .from(walkthroughs)
    .where(and(eq(walkthroughs.id, id), eq(walkthroughs.orgId, org.id), eq(walkthroughs.kind, "setup")));
  if (!walk) notFound();
  const [site] = walk.siteId ? await db.select().from(locations).where(and(eq(locations.id, walk.siteId), eq(locations.orgId, org.id))) : [];
  const answers = (await db.select().from(walkAnswers).where(eq(walkAnswers.walkthroughId, walk.id))) as Answer[];
  const list = checklist(walk.checklistVersion);
  const ends = looseEnds(list, site?.features ?? [], walk.skippedSections, answers);
  const groups = list.sections.map((s) => ({ section: s, ends: ends.filter((e) => e.sectionId === s.id) })).filter((g) => g.ends.length);

  return (
    <>
      <PageHeader
        title="To find out later"
        subtitle={`${site?.name ?? walk.name} · ${ends.length} left`}
        back={{ href: `/setup/${walk.id}`, label: "Back to the walk" }}
      />
      {ends.length === 0 ? (
        <Empty title="Nothing left to look up">
          Anything you mark “Later” on the walk shows up here.
        </Empty>
      ) : (
        <div className="space-y-5">
          <p className="text-sm text-slate-600">
            Look these up from invoices, contracts or a phone call, and fill them in here. Each one leaves the list when it&apos;s answered.
          </p>
          {groups.map((g) => (
            <section key={g.section.id}>
              <h2 className="mb-2 flex items-baseline justify-between gap-3 font-semibold text-slate-900">
                {sectionName(g.section)}
                <Link href={`/setup/${walk.id}?s=${g.section.id}`} className="text-sm font-medium text-brand hover:underline">
                  Open on the walk
                </Link>
              </h2>
              <Card className="divide-y divide-slate-100 overflow-hidden">
                {g.ends.map((e) => (
                  <LooseEndRow key={`${e.answerId}:${e.key}`} walkId={walk.id} end={e} />
                ))}
              </Card>
            </section>
          ))}
        </div>
      )}
      <p className="mt-6">
        <Link href={`/setup/${walk.id}/file`} className="font-semibold text-brand hover:underline">
          Review and file this walk →
        </Link>
      </p>
    </>
  );
}
