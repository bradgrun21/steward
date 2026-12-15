import Link from "next/link";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { walkClient, walkNewClient } from "@/app/actions/setup-walk";
import { ActionForm, Submit } from "@/components/action-form";
import { SetupStart } from "@/components/setup-start";
import { Card, Field, PageHeader, Tag, inputClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireSiteAdmin } from "@/lib/auth";
import { checklist, featureLabel, looseEnds, sectionName, sectionProgress, sectionsFor, type Answer } from "@/lib/checklist";
import { formatDateTime } from "@/lib/dates";

export const metadata = { title: "Setup walk" };

const { organizations, locations, walkthroughs, walkAnswers } = schema;

// The first walk of a building. Only the site administrator sees it.
export default async function SetupPage() {
  const { org, home } = await requireSiteAdmin();
  const homeId = home?.id ?? org.id;
  const db = await getDb();
  const [orgs, sites, walks, answers] = await Promise.all([
    db.select({ id: organizations.id, name: organizations.name }).from(organizations).orderBy(asc(organizations.name)),
    db
      .select({ id: locations.id, name: locations.name, features: locations.features })
      .from(locations)
      .where(and(eq(locations.orgId, org.id), isNull(locations.parentId)))
      .orderBy(asc(locations.name)),
    db
      .select()
      .from(walkthroughs)
      .where(and(eq(walkthroughs.orgId, org.id), eq(walkthroughs.kind, "setup")))
      .orderBy(desc(walkthroughs.createdAt)),
    db.select().from(walkAnswers).where(eq(walkAnswers.orgId, org.id)),
  ]);
  const list = checklist();
  const others = orgs.filter((o) => o.id !== org.id);

  return (
    <>
      <PageHeader
        title="Setup walk"
        subtitle="Walk a building once with the checklist. Mark anything you don't know as “Later” and look it up at your desk."
      />

      <Card className="mb-6 p-5">
        <p className="text-sm text-slate-500">Setting up</p>
        <p data-current-client className="flex items-center gap-2 text-lg font-bold text-slate-900">
          {org.name} {org.id === homeId && <Tag>Yours</Tag>}
        </p>
        <details className="mt-3" open={others.length === 0 ? undefined : false}>
          <summary className="cursor-pointer text-sm font-semibold text-brand">Walk a different client, or a new one</summary>
          <div className="mt-3 space-y-4">
            {others.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {others.map((o) => (
                  <form key={o.id} action={walkClient.bind(null, o.id)}>
                    <button className={secondaryButtonClass}>
                      {o.name}
                      {o.id === homeId ? " (yours)" : ""}
                    </button>
                  </form>
                ))}
              </div>
            )}
            <ActionForm action={walkNewClient} className="max-w-md">
              <Field label="New client" hint="Adds the client and switches to it. You can invite their admin later from Clients.">
                <input name="orgName" maxLength={120} placeholder="e.g. Sunrise Bakery" className={inputClass} />
              </Field>
              <Submit variant="secondary" className="mt-2">Add and walk this client</Submit>
            </ActionForm>
          </div>
        </details>
      </Card>

      {walks.length > 0 && (
        <Card className="mb-6 divide-y divide-slate-100 overflow-hidden">
          {walks.map((w) => {
            const site = sites.find((s) => s.id === w.siteId);
            const features = site?.features ?? [];
            const mine = answers.filter((a) => a.walkthroughId === w.id) as Answer[];
            const wl = checklist(w.checklistVersion);
            const parts = sectionsFor(wl, features, w.skippedSections).map((s) => sectionProgress(s, features, mine));
            const done = parts.reduce((n, p) => n + p.done, 0);
            const total = parts.reduce((n, p) => n + p.total, 0);
            const ends = looseEnds(wl, features, w.skippedSections, mine).length;
            return (
              <div key={w.id} data-walk={site?.name ?? w.name} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                <div className="min-w-0">
                  <Link href={`/setup/${w.id}`} className="font-semibold text-slate-900 hover:underline">
                    {site?.name ?? w.name}
                  </Link>
                  <p className="text-sm text-slate-500">
                    {done} of {total} checked · started {formatDateTime(w.createdAt, org.timezone)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {ends > 0 && (
                    <Link href={`/setup/${w.id}/loose-ends`} className={`${secondaryButtonClass} !border-amber-400 !bg-amber-50 !text-amber-900`}>
                      {ends} to find out
                    </Link>
                  )}
                  <Link href={`/setup/${w.id}/file`} className={secondaryButtonClass}>
                    Review and file
                  </Link>
                  <Link href={`/setup/${w.id}`} className={secondaryButtonClass}>
                    {done === total ? "Open" : "Keep walking"}
                  </Link>
                </div>
              </div>
            );
          })}
        </Card>
      )}

      <Card className="p-5">
        <h2 className="mb-4 font-semibold text-slate-900">Start a walk at {org.name}</h2>
        <SetupStart
          sites={sites}
          features={list.enums.siteFeatures.map((f) => ({ key: f, label: featureLabel(f) }))}
          sections={list.sections.map((s) => ({ id: s.id, name: sectionName(s) }))}
        />
      </Card>
    </>
  );
}
