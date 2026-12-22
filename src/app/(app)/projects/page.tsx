import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { dollars } from "@/lib/money";
import { projectSum } from "@/lib/project-math";
import { locationOptions } from "@/lib/queries";
import { NewProject, ProjectDirectory } from "./project-directory";

export const metadata = { title: "Projects" };

const { projects, projectLines, projectDocs } = schema;

export default async function ProjectsPage() {
  const { org } = await requireTab("capital");
  const db = await getDb();
  const [list, lines, docs, places] = await Promise.all([
    db.select().from(projects).where(eq(projects.orgId, org.id)).orderBy(desc(projects.createdAt)),
    db.select().from(projectLines).where(eq(projectLines.orgId, org.id)),
    db.select({ projectId: projectDocs.projectId, lineId: projectDocs.lineId, kind: projectDocs.kind, amountCents: projectDocs.amountCents }).from(projectDocs).where(eq(projectDocs.orgId, org.id)),
    locationOptions(org.id),
  ]);

  const rank = { active: 0, planning: 1, on_hold: 2, done: 3 } as const;
  const labels = new Map(places.map(place => [place.id, place.label]));
  const rows = list.map(({ id, name, locationId, status, startDate, targetDate }) => {
    const files = docs.filter(d => d.projectId === id);
    const { initial, actual } = projectSum(lines.filter(l => l.projectId === id), files);
    return {
      id, name, status, startDate, targetDate, initial, actual, files: files.length,
      locationId, location: locationId ? labels.get(locationId) ?? null : null,
    };
  }).sort((a, b) => rank[a.status] - rank[b.status]);
  const open = rows.filter(r => r.status !== "done");
  const planned = open.reduce((sum, row) => sum + row.initial, 0);
  const spent = open.reduce((sum, row) => sum + row.actual, 0);

  return (
    <>
      <header className="st-group-header">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-3 md:grid-cols-[minmax(0,1fr)_auto_auto]">
          <div className="min-w-0">
            <h1>Projects</h1>
            <p>{open.length} open · {rows.length - open.length} finished</p>
          </div>
          {(planned > 0 || spent > 0) && (
            <dl className="order-last col-span-full grid grid-cols-2 gap-2 border-t border-emerald-900/10 pt-3 text-sm md:order-none md:col-span-1 md:mr-6 md:gap-6 md:border-0 md:pt-0">
              <div>
                <dt className="text-xs text-slate-600 sm:text-sm">Open budget</dt>
                <dd className="font-semibold wrap-anywhere text-brand-dark tabular-nums sm:text-base">{dollars(planned)}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-600 sm:text-sm">Spent</dt>
                <dd className={`font-semibold wrap-anywhere tabular-nums sm:text-base ${spent > planned ? "text-red-700" : "text-brand-dark"}`}>{dollars(spent)}</dd>
              </div>
            </dl>
          )}
          <NewProject places={places.map(({ id, label }) => ({ id, label }))} />
        </div>
      </header>
      <ProjectDirectory rows={rows} />
    </>
  );
}
