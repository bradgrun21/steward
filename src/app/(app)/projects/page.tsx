import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { createProject } from "@/app/actions/projects";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Empty, Field, PageHeader, Tag, inputClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { dollars } from "@/lib/money";
import { PROJECT_STATUS, projectSum } from "@/lib/project-math";
import { locationOptions } from "@/lib/queries";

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
  const rows = list
    .map((p) => ({ p, sum: projectSum(lines.filter((l) => l.projectId === p.id), docs.filter((d) => d.projectId === p.id)), files: docs.filter((d) => d.projectId === p.id).length }))
    .sort((a, b) => rank[a.p.status] - rank[b.p.status]);
  const open = rows.filter((r) => r.p.status !== "done");

  return (
    <>
      <PageHeader
        title="Projects"
        subtitle={
          rows.length
            ? `${open.length} open. ${dollars(open.reduce((n, r) => n + r.sum.initial, 0))} planned and ${dollars(open.reduce((n, r) => n + r.sum.actual, 0))} spent so far on open projects.`
            : "Remodels, build-outs and other one-off work: the quotes, the bills, the timeline, and what it was meant to cost against what it did."
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-3 lg:col-span-2" data-projects>
          {rows.length === 0 && <Empty title="No projects yet">Start one on this page, then add its quotes and timeline.</Empty>}
          {rows.map(({ p, sum, files }) => (
            <Card key={p.id} className="p-4">
              <Link href={`/projects/${p.id}`} data-project={p.name} className="block">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="font-semibold text-slate-900">{p.name}</h2>
                    <p className="text-sm text-slate-500">
                      {[places.find((l) => l.id === p.locationId)?.label, p.startDate || p.targetDate ? `${p.startDate ? formatDate(p.startDate) : "No start"} to ${p.targetDate ? formatDate(p.targetDate) : "no finish date"}` : null, `${files} file${files === 1 ? "" : "s"}`]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <Tag>{PROJECT_STATUS[p.status]}</Tag>
                </div>
                <dl className="mt-3 grid grid-cols-3 gap-3 text-sm">
                  <div>
                    <dt className="text-xs text-slate-500">Initial</dt>
                    <dd className="font-semibold text-slate-900">{dollars(sum.initial)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Actual so far</dt>
                    <dd className="font-semibold text-slate-900">{dollars(sum.actual)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">{sum.actual > sum.initial ? "Over" : "Left"}</dt>
                    <dd className={`font-semibold ${sum.actual > sum.initial ? "text-red-700" : "text-emerald-700"}`}>{dollars(Math.abs(sum.over))}</dd>
                  </div>
                </dl>
              </Link>
            </Card>
          ))}
        </div>
        <Card className="h-fit p-5">
          <div data-new-project>
            <h2 className="mb-3 font-semibold text-slate-900">Start a project</h2>
            <ActionForm action={createProject} className="space-y-3">
              <Field label="Name">
                <input name="name" required maxLength={120} placeholder="e.g. Nursery remodel" className={inputClass} />
              </Field>
              <Field label="Building or area">
                <select name="locationId" defaultValue="" className={inputClass}>
                  <option value="">Not set</option>
                  {places.map((l) => (
                    <option key={l.id} value={l.id}>{l.label}</option>
                  ))}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Start">
                  <input name="startDate" type="date" className={inputClass} />
                </Field>
                <Field label="Finish by">
                  <input name="targetDate" type="date" className={inputClass} />
                </Field>
              </div>
              <Submit>Start project</Submit>
            </ActionForm>
          </div>
        </Card>
      </div>
    </>
  );
}
