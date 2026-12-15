import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { setSectionSkipped, setWalkFeatures } from "@/app/actions/setup-walk";
import { ActionForm, Submit } from "@/components/action-form";
import { SetupWalk } from "@/components/setup-walk";
import { PageHeader, buttonClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireSiteAdmin } from "@/lib/auth";
import { checklist, featureLabel, itemsFor, looseEnds, sectionName, sectionProgress, sectionsFor, type Answer } from "@/lib/checklist";

export const metadata = { title: "Setup walk" };

const { walkthroughs, walkAnswers, locations } = schema;

export default async function SetupWalkPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ s?: string }> }) {
  const { org } = await requireSiteAdmin();
  const { id } = await params;
  const { s } = await searchParams;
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
  const features = site?.features ?? [];
  const sections = sectionsFor(list, features, walk.skippedSections);
  const skipped = list.sections.filter((x) => walk.skippedSections.includes(x.id));
  const current = sections.find((x) => x.id === s) ?? sections[0];
  const at = sections.indexOf(current);
  const next = sections[at + 1];
  const ends = looseEnds(list, features, walk.skippedSections, answers).length;
  const items = itemsFor(current, features);

  return (
    <>
      <PageHeader
        title={site?.name ?? walk.name}
        subtitle={`Setup walk · ${org.name}`}
        back={{ href: "/setup", label: "Setup walks" }}
        action={
          <Link
            href={`/setup/${walk.id}/loose-ends`}
            data-loose-count={ends}
            className={`${secondaryButtonClass} ${ends ? "!border-amber-400 !bg-amber-50 !text-amber-900" : ""}`}
          >
            {ends} to find out later
          </Link>
        }
      />
      <div className="lg:grid lg:grid-cols-[15rem_1fr] lg:gap-6">
        <nav aria-label="Sections" className="mb-4 lg:mb-0">
          <ul className="flex gap-2 overflow-x-auto pb-2 lg:flex-col lg:gap-1 lg:overflow-visible lg:pb-0">
            {sections.map((x) => {
              const p = sectionProgress(x, features, answers);
              const on = x.id === current.id;
              return (
                <li key={x.id} className="shrink-0">
                  <Link
                    href={`/setup/${walk.id}?s=${x.id}`}
                    data-section={x.id}
                    aria-current={on ? "page" : undefined}
                    className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm font-medium ${
                      on ? "border-brand bg-brand-soft text-brand-dark" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span className="whitespace-nowrap lg:whitespace-normal">{sectionName(x)}</span>
                    <span className={`text-xs font-semibold ${p.done === p.total ? "text-emerald-700" : "text-slate-500"}`}>
                      {p.done === p.total ? "✓ " : ""}
                      {p.done}/{p.total}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {skipped.length > 0 && (
            <div className="mt-3 hidden text-sm lg:block" data-skipped>
              <p className="mb-1 font-semibold text-slate-500">Skipped</p>
              {skipped.map((x) => (
                <form key={x.id} action={setSectionSkipped.bind(null, walk.id, x.id, false)} className="flex items-center justify-between gap-2 py-1">
                  <span className="text-slate-500">{sectionName(x)}</span>
                  <button className="font-medium text-brand hover:underline">Bring back</button>
                </form>
              ))}
            </div>
          )}
        </nav>

        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-slate-900">{sectionName(current)}</h2>
            {sections.length > 1 && (
              <form action={setSectionSkipped.bind(null, walk.id, current.id, true)}>
                <button className="text-sm font-medium text-slate-500 hover:text-slate-800 hover:underline">Skip this whole section</button>
              </form>
            )}
          </div>
          <SetupWalk key={current.id} walkId={walk.id} sectionId={current.id} items={items} initial={answers.filter((a) => a.sectionId === current.id)} />

          <div className="mt-5 flex flex-wrap gap-2">
            {next ? (
              <Link href={`/setup/${walk.id}?s=${next.id}`} className={`${buttonClass} !py-3`}>
                Next: {sectionName(next)} →
              </Link>
            ) : (
              <Link href={`/setup/${walk.id}/loose-ends`} className={`${buttonClass} !py-3`}>
                Last section. See what&apos;s left to find out →
              </Link>
            )}
            <Link href={`/setup/${walk.id}/file`} data-file-link className={`${secondaryButtonClass} !py-3`}>
              Review and file
            </Link>
          </div>

          <details className="mt-8 rounded-xl border border-slate-200 bg-white p-4">
            <summary className="cursor-pointer text-sm font-semibold text-slate-800">What this building has, and skipped sections</summary>
            <ActionForm action={setWalkFeatures.bind(null, walk.id)} className="mt-3">
              <div className="grid gap-2 sm:grid-cols-2">
                {list.enums.siteFeatures.map((f) => (
                  <label key={f} className="flex items-center gap-2.5 text-sm text-slate-800">
                    <input type="checkbox" name="feature" value={f} defaultChecked={features.includes(f)} className="h-5 w-5" />
                    {featureLabel(f)}
                  </label>
                ))}
              </div>
              <Submit variant="secondary" className="mt-3">Save</Submit>
            </ActionForm>
            {skipped.length > 0 && (
              <div className="mt-4 border-t border-slate-100 pt-3 text-sm">
                <p className="mb-1 font-semibold text-slate-700">Skipped sections</p>
                {skipped.map((x) => (
                  <form key={x.id} action={setSectionSkipped.bind(null, walk.id, x.id, false)} className="flex items-center gap-3 py-1">
                    <span className="text-slate-600">{sectionName(x)}</span>
                    <button className="font-medium text-brand hover:underline">Bring back</button>
                  </form>
                ))}
              </div>
            )}
          </details>
        </div>
      </div>
    </>
  );
}
