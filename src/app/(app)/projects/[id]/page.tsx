import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { addProjectFiles, deleteProject, removeLine, removeProjectFile, removeStep, saveLine, saveProject, saveStep, toggleStep } from "@/app/actions/projects";
import { ActionForm, Submit } from "@/components/action-form";
import { fileInputClass } from "@/components/documents-card";
import { PrintButton } from "@/components/print-button";
import { ProjectSection } from "./project-section";
import { Field, PageHeader, Tag, inputClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import type { ProjectLine, ProjectStep } from "@/db/schema";
import { isUuid } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { formatDate, todayIn } from "@/lib/dates";
import { dollars } from "@/lib/money";
import { DOC_KINDS, PROJECT_STATUS, bar, marker, projectSum, timelineSpan, type DocKind, type LineSum } from "@/lib/project-math";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Project" };

const { projects, projectLines, projectDocs, projectSteps, vendors } = schema;
const amountOf = (c: number | null) => (c === null ? "" : (c / 100).toFixed(c % 100 ? 2 : 0));
const money = (c: number | null) => (c === null ? "—" : dollars(c));

const reveal = "st-link w-fit min-h-11 py-3";
const editor = "rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4";

function Amounts({ initial, actual, over }: Pick<LineSum, "initial" | "actual" | "over">) {
  return (
    <dl className="flex flex-wrap justify-between gap-2 tabular-nums sm:grid sm:grid-cols-3 sm:text-right">
      <div>
        <dt className="text-xs font-normal text-slate-500">Initial</dt>
        <dd>{money(initial)}</dd>
      </div>
      <div>
        <dt className="text-xs font-normal text-slate-500">Actual</dt>
        <dd>{money(actual)}</dd>
      </div>
      <div>
        <dt className="text-xs font-normal text-slate-500">Difference</dt>
        <dd className={over === null ? "text-slate-500" : over > 0 ? "text-red-700" : "text-emerald-700"}>
          {over === null ? "—" : over === 0 ? "On budget" : `${dollars(Math.abs(over))} ${over > 0 ? "over" : "under"}`}
        </dd>
      </div>
    </dl>
  );
}

function LineForm({ projectId, line, vendorList, fromInvoices, parentId }: { projectId: string; line: ProjectLine | null; vendorList: { id: string; name: string }[]; fromInvoices?: boolean; parentId?: string }) {
  return (
    <ActionForm action={saveLine.bind(null, projectId, line?.id ?? null)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
      {parentId && <input type="hidden" name="parentId" value={parentId} />}
      <Field label={parentId ? "Part" : "What it's for"}>
        <input name="name" required maxLength={120} defaultValue={line?.name ?? ""} placeholder={parentId ? "e.g. Materials" : "e.g. Flooring"} className={inputClass} />
      </Field>
      <Field label="Vendor (optional)">
        <select name="vendorId" defaultValue={line?.vendorId ?? ""} className={inputClass}>
          <option value="">Not set</option>
          {vendorList.map((v) => (
            <option key={v.id} value={v.id}>{v.name}</option>
          ))}
        </select>
      </Field>
      <Field label="Initial price">
        <input name="initial" inputMode="decimal" defaultValue={amountOf(line?.initialCents ?? null)} placeholder="0.00" className={inputClass} />
      </Field>
      <Field label="Actual cost" hint={fromInvoices ? "Comes from this line's invoices." : undefined}>
        <input name="actual" inputMode="decimal" defaultValue={amountOf(line?.actualCents ?? null)} placeholder={fromInvoices ? "From invoices" : "0.00"} className={inputClass} />
      </Field>
      <Field label="Note (optional)" className="sm:col-span-2 lg:col-span-3">
        <input name="note" maxLength={500} defaultValue={line?.note ?? ""} className={inputClass} />
      </Field>
      <Submit variant={line ? "secondary" : "primary"}>{line ? "Save" : parentId ? "Add part" : "Add line"}</Submit>
    </ActionForm>
  );
}

function StepForm({ projectId, step }: { projectId: string; step: ProjectStep | null }) {
  return (
    <ActionForm action={saveStep.bind(null, projectId, step?.id ?? null)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_1fr_1fr_auto] sm:items-end">
      <Field label="Step">
        <input name="title" required maxLength={120} defaultValue={step?.title ?? ""} placeholder="e.g. Demolition" className={inputClass} />
      </Field>
      <Field label="Starts">
        <input name="startDate" type="date" required defaultValue={step?.startDate ?? ""} className={inputClass} />
      </Field>
      <Field label="Ends">
        <input name="endDate" type="date" defaultValue={step?.endDate ?? ""} className={inputClass} />
      </Field>
      {step?.done && <input type="hidden" name="done" value="on" />}
      <Submit variant={step ? "secondary" : "primary"}>{step ? "Save" : "Add step"}</Submit>
    </ActionForm>
  );
}

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { org, user } = await requireTab("capital");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = await getDb();
  const [p] = await db.select().from(projects).where(and(eq(projects.id, id), eq(projects.orgId, org.id)));
  if (!p) notFound();
  const [lines, docs, steps, vendorList, places] = await Promise.all([
    db.select().from(projectLines).where(eq(projectLines.projectId, p.id)).orderBy(asc(projectLines.createdAt)),
    db.select().from(projectDocs).where(eq(projectDocs.projectId, p.id)).orderBy(desc(projectDocs.createdAt)),
    db.select().from(projectSteps).where(eq(projectSteps.projectId, p.id)).orderBy(asc(projectSteps.startDate), asc(projectSteps.endDate)),
    db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.orgId, org.id)).orderBy(asc(vendors.name)),
    locationOptions(org.id),
  ]);
  const sum = projectSum(lines, docs);
  const today = todayIn(org.timezone);
  const span = timelineSpan([p.startDate, p.targetDate, ...steps.flatMap((s) => [s.startDate, s.endDate])]);
  const now = span ? marker(span, today) : null;
  const finish = span && p.targetDate ? marker(span, p.targetDate) : null;
  const vendorName = (vid: string | null) => vendorList.find((v) => v.id === vid)?.name ?? null;
  const lineName = (lid: string | null) => {
    const l = lines.find((x) => x.id === lid);
    const parent = l?.parentId ? lines.find((x) => x.id === l.parentId) : null;
    return l ? (parent ? `${parent.name} › ${l.name}` : l.name) : null;
  };
  // parts listed straight after the line they belong to
  const ordered = lines.filter((l) => !l.parentId || !lines.some((x) => x.id === l.parentId)).flatMap((l) => [l, ...lines.filter((c) => c.parentId === l.id)]);
  const late = steps.filter((s) => !s.done && s.endDate < today).length;
  const over = sum.actual > sum.initial;
  const pct = sum.initial ? Math.round((sum.actual / sum.initial) * 100) : null;

  const done = steps.filter((s) => s.done).length;
  const location = places.find((l) => l.id === p.locationId)?.label;
  const dates = p.startDate && p.targetDate ? `${formatDate(p.startDate)} – ${formatDate(p.targetDate)}`
    : p.startDate ? `Starts ${formatDate(p.startDate)}` : p.targetDate && `Finish by ${formatDate(p.targetDate)}`;

  return (
    <div className="wrap-anywhere">
      <div className="relative">
        <PageHeader
          grouped
          title={p.name}
          subtitle={<>
            <span className="font-semibold text-brand-dark">{PROJECT_STATUS[p.status]}</span>
            {location && ` · ${location}`}
            {dates && <span className="mt-1 block">{dates}</span>}
          </>}
          back={{ href: "/projects", label: "Projects" }}
          action={<div className="max-sm:absolute max-sm:top-2 max-sm:right-3"><PrintButton /></div>}
        />
      </div>
      {p.description && <p className="mb-4 whitespace-pre-wrap text-sm text-slate-700">{p.description}</p>}

      <dl data-project-totals className="st-tree mb-4 grid grid-cols-2 gap-x-3 gap-y-4 p-4 sm:grid-cols-4 sm:p-6">
        {[
          { label: "Initial budget", value: sum.initial },
          { label: "Actual so far", value: sum.actual },
          { label: over ? "Over budget" : "Budget left", value: Math.abs(sum.over), tone: over ? "text-red-700" : "text-brand" },
          { label: "Still to come", value: sum.stillToCome },
        ].map((t) => (
          <div key={t.label}>
            <dt className="text-sm text-slate-600">{t.label}</dt>
            <dd className={`mt-0.5 text-lg font-semibold tracking-tight tabular-nums md:text-2xl ${t.tone ?? "text-slate-900"}`}>{dollars(t.value)}</dd>
          </div>
        ))}
      </dl>

      <div className="st-tree">
        <ProjectSection title="Budget" icon="expenses" count={sum.lines.length}
          summary={pct !== null ? `${pct}% spent` : "Lines, parts and costs"}>
          <div data-breakdown>
            <details className="no-print" data-add-line open={!sum.lines.length}>
              <summary className={reveal}>Add a line</summary>
              <div className={editor}>
                <LineForm projectId={p.id} line={null} vendorList={vendorList} />
              </div>
            </details>
            {sum.lines.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">No lines yet. You can also add a line when you file a quote.</p>
            ) : (
              <div className="mt-2 divide-y divide-slate-100 border-t border-slate-100 text-sm">
                {sum.lines.flatMap((top) => [{ l: top, part: false, of: "" }, ...top.parts.map((c) => ({ l: c, part: true, of: top.name }))]).map(({ l, part, of }) => {
                  const line = lines.find((x) => x.id === l.id) ?? null;
                  const summed = l.parts.some((c) => c.initial !== null || c.actual !== null);
                  const notes = [
                    line ? vendorName(line.vendorId) : null,
                    l.parts.length ? `${l.parts.length} part${l.parts.length === 1 ? "" : "s"}${summed ? ", added up" : ""}` : null,
                    l.quotes ? `${l.quotes} quote${l.quotes === 1 ? "" : "s"}` : null,
                    l.invoices ? `${l.invoices} invoice${l.invoices === 1 ? "" : "s"}` : null,
                    line?.note,
                  ].filter(Boolean).join(" · ");
                  return (
                    <div key={l.id ?? "loose"} data-line={part ? undefined : l.name} data-part={part ? l.name : undefined}
                      data-part-of={part ? of : undefined}
                      className={`break-inside-avoid pt-3 pb-1 print:pb-3 ${part ? "ml-2 border-l-2 border-brand-soft pl-3 sm:ml-6" : ""}`}>
                      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_60%]">
                        <div>
                          <h3 className={part ? "font-medium" : "font-semibold"}>{l.name}</h3>
                          {notes && <p className="text-xs text-slate-500">{notes}</p>}
                        </div>
                        <Amounts initial={l.initial} actual={l.actual} over={l.over} />
                      </div>
                      {line && (
                        <div className="no-print flex flex-wrap items-start gap-x-4">
                          <details className="min-w-0 open:w-full">
                            <summary className={reveal}>Change</summary>
                            <div className={editor}>
                              {summed && <p className="mb-2 text-xs text-slate-600">The totals above include priced parts. You can still edit the original line amounts here.</p>}
                              <LineForm projectId={p.id} line={line} vendorList={vendorList} fromInvoices={l.invoices > 0 && !l.parts.length} />
                              <ActionForm action={removeLine.bind(null, p.id, line.id)} className="mt-2">
                                <Submit variant="link-danger" confirm={`Remove “${line.name}”${l.parts.length ? ` and its ${l.parts.length} part${l.parts.length === 1 ? "" : "s"}` : ""} from the breakdown? Files stay on the project.`}>
                                  {part ? "Remove part" : "Remove line"}
                                </Submit>
                              </ActionForm>
                            </div>
                          </details>
                          {!part && (
                            <details data-break-out className="min-w-0 open:w-full">
                              <summary className={reveal}>Add a part</summary>
                              <div className={editor}>
                                <p className="mb-2 text-xs text-slate-600">Add materials, labor or other parts of {line.name}. Priced parts roll up into this line.</p>
                                <LineForm projectId={p.id} line={null} parentId={line.id} vendorList={vendorList} />
                              </div>
                            </details>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                <div className="grid break-inside-avoid gap-2 pt-3 font-semibold sm:grid-cols-[minmax(0,1fr)_60%]" data-total-row>
                  Project total
                  <Amounts initial={sum.initial} actual={sum.actual} over={sum.over} />
                </div>
                <p className="mt-3 text-xs text-slate-500">Still to come includes the initial prices of lines or parts with no actual cost yet.</p>
              </div>
            )}
          </div>
        </ProjectSection>

        <ProjectSection title="Timeline" icon="calendar"
          summary={steps.length ? <>
            {done} of {steps.length} steps done
            {late > 0 && <span className="font-semibold text-red-700"> · {late} late</span>}
          </> : "Steps and due dates"}>
          <div data-timeline>
            {span && <p className="text-sm text-slate-600">{formatDate(span.from)} to {formatDate(span.to)}</p>}
            <details className="no-print" data-add-step open={!steps.length}>
              <summary className={reveal}>Add a step</summary>
              <div className={editor}>
                <StepForm projectId={p.id} step={null} />
              </div>
            </details>
            {steps.length === 0 || !span ? (
              <p className="mt-2 text-sm text-slate-500">No steps scheduled yet.</p>
            ) : (
              <div className="mt-4">
                <ul className="space-y-2">
                  {steps.map((s) => {
                    const b = bar(span, s.startDate, s.endDate);
                    const isLate = !s.done && s.endDate < today;
                    return (
                      <li key={s.id} data-step={s.title} className="break-inside-avoid">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                          <span className={`font-medium ${s.done ? "text-slate-500 line-through" : "text-slate-900"}`}>{s.title}</span>
                          <span className={`text-xs ${isLate ? "font-semibold text-red-700" : "text-slate-500"}`}>
                            {s.startDate === s.endDate ? formatDate(s.startDate) : `${formatDate(s.startDate)} to ${formatDate(s.endDate)}`}
                            {s.done ? " · done" : isLate ? " · late" : ""}
                          </span>
                        </div>
                        <div className="relative mt-2 h-3 rounded-full bg-slate-100">
                          {now !== null && <span data-today className="absolute -inset-y-1 z-10 w-0.5 -translate-x-1/2 bg-slate-900" style={{ left: `${now}%` }} title="Today" />}
                          {finish !== null && <span className="absolute -inset-y-1 -translate-x-1/2 border-l-2 border-dashed border-amber-600" style={{ left: `${finish}%` }} title="Finish by" />}
                          <div
                            data-bar
                            className={`h-3 rounded-full ${s.done ? "bg-emerald-600" : isLate ? "bg-red-600" : "bg-sky-700"}`}
                            style={{ marginLeft: `${b.left}%`, width: `${Math.min(100 - b.left, b.width)}%`, printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}
                          />
                        </div>
                        <div className="no-print mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                          <ActionForm action={toggleStep.bind(null, p.id, s.id)}>
                            <Submit variant="secondary" className="min-h-11 px-3!">{s.done ? "Not done" : "Mark done"}</Submit>
                          </ActionForm>
                          <details className="min-w-0 open:w-full">
                            <summary className={reveal}>Change</summary>
                            <div className={editor}>
                              <StepForm projectId={p.id} step={s} />
                              <ActionForm action={removeStep.bind(null, p.id, s.id)} className="mt-2">
                                <Submit variant="link-danger" confirm={`Remove “${s.title}” from the timeline?`}>Remove step</Submit>
                              </ActionForm>
                            </div>
                          </details>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                  <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-sky-700" /> Planned</span>
                  <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-600" /> Done</span>
                  <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-red-600" /> Late</span>
                  {now !== null && <span className="flex items-center gap-1"><span className="inline-block h-3 w-0.5 bg-slate-900" /> Today</span>}
                  {finish !== null && <span className="flex items-center gap-1"><span className="inline-block h-3 border-l-2 border-dashed border-amber-600" /> Finish by</span>}
                </p>
              </div>
            )}
          </div>
        </ProjectSection>

        <ProjectSection title="Quotes and files" icon="inbox" count={docs.length} summary="Invoices, plans and photos">
          <div data-project-files>
            <details className="no-print" open={!docs.length}>
              <summary className={reveal}>Add a file or amount</summary>
              <div className={editor}>
                <ActionForm action={addProjectFiles.bind(null, p.id)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="What it is">
                    <select name="kind" defaultValue="quote" className={inputClass}>
                      {Object.entries(DOC_KINDS).map(([k, label]) => (
                        <option key={k} value={k}>{label}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Which line">
                    <select name="lineId" defaultValue={lines.length ? "" : "new"} className={inputClass}>
                      <option value="">The project as a whole</option>
                      {ordered.map((l) => (
                        <option key={l.id} value={l.id}>{lineName(l.id)}</option>
                      ))}
                      <option value="new">A new line (name it here)</option>
                    </select>
                  </Field>
                  <Field label="New line's name">
                    <input name="newLine" maxLength={120} placeholder="Only for a new line" className={inputClass} />
                  </Field>
                  <Field label="Amount">
                    <input name="amount" inputMode="decimal" placeholder="0.00" className={inputClass} />
                  </Field>
                  <Field label="Files (up to 10)" className="sm:col-span-2">
                    <input name="file" type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" className={fileInputClass} />
                  </Field>
                  <Field label="Date on it (optional)">
                    <input name="docDate" type="date" className={inputClass} />
                  </Field>
                  <Field label="Note (optional)">
                    <input name="note" maxLength={300} placeholder="e.g. Second bid" className={inputClass} />
                  </Field>
                  <label className="flex items-start gap-2 text-sm text-slate-700 sm:col-span-2 lg:col-span-3">
                    <input type="checkbox" name="asInitial" defaultChecked className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                    <span>If this is a quote, use its amount as the line&apos;s initial price. Untick for a bid you are only comparing.</span>
                  </label>
                  <div className="sm:col-span-2 lg:col-span-4">
                    <Submit>Add to the project</Submit>
                    <p className="mt-2 text-xs text-slate-500">Invoices count toward the line&apos;s actual cost. An amount can be recorded with no file.</p>
                  </div>
                </ActionForm>
              </div>
            </details>
            {docs.length === 0 && <p className="mt-2 text-sm text-slate-500">No files or amounts yet.</p>}
            {docs.length > 0 && (
              <ul className="mt-2 divide-y divide-slate-100 border-y border-slate-100">
                {docs.map((d) => (
                  <li key={d.id} data-file={d.filename ?? "amount"} className="flex break-inside-avoid flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
                    <div className="min-w-0">
                      <Tag>{DOC_KINDS[d.kind as DocKind] ?? "Other"}</Tag>{" "}
                      {d.storedName ? (
                        <a href={`/projects/${p.id}/file/${d.id}`} target="_blank" rel="noreferrer" className="font-medium text-brand hover:underline">{d.filename}</a>
                      ) : (
                        <span className="text-slate-700">Recorded without a file</span>
                      )}
                      <span className="block text-xs text-slate-500">{[lineName(d.lineId), d.docDate ? formatDate(d.docDate) : null, d.note].filter(Boolean).join(" · ")}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      {d.amountCents !== null && <span className="font-semibold text-slate-900">{dollars(d.amountCents)}</span>}
                      <ActionForm action={removeProjectFile.bind(null, p.id, d.id)} className="no-print">
                        <Submit variant="link-danger" className="min-h-11" confirm="Remove this from the project?">Remove</Submit>
                      </ActionForm>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </ProjectSection>

        <ProjectSection title="Project details" icon="settings" summary="Status, location and dates" print={false}>
          <div data-project-details>
            <ActionForm action={saveProject.bind(null, p.id)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Name" className="sm:col-span-2">
                <input name="name" required maxLength={120} defaultValue={p.name} className={inputClass} />
              </Field>
              <Field label="Building or area">
                <select name="locationId" defaultValue={p.locationId ?? ""} className={inputClass}>
                  <option value="">Not set</option>
                  {places.map((l) => (
                    <option key={l.id} value={l.id}>{l.label}</option>
                  ))}
                </select>
              </Field>
              <Field label="Status">
                <select name="status" defaultValue={p.status} className={inputClass}>
                  {Object.entries(PROJECT_STATUS).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
              </Field>
              <Field label="Start">
                <input name="startDate" type="date" defaultValue={p.startDate ?? ""} className={inputClass} />
              </Field>
              <Field label="Finish by">
                <input name="targetDate" type="date" defaultValue={p.targetDate ?? ""} className={inputClass} />
              </Field>
              <Field label="Description" className="sm:col-span-2">
                <textarea name="description" rows={2} maxLength={2000} defaultValue={p.description} className={inputClass} />
              </Field>
              <div className="sm:col-span-2 lg:col-span-4">
                <Submit variant="secondary">Save details</Submit>
              </div>
            </ActionForm>
            {user.role === "admin" && (
              <form action={deleteProject.bind(null, p.id)} className="mt-4 border-t border-slate-100 pt-4">
                <Submit variant="link-danger" confirm={`Delete “${p.name}” with its lines, timeline and ${docs.length} file${docs.length === 1 ? "" : "s"}? This can't be undone.`}>Delete this project</Submit>
              </form>
            )}
          </div>
        </ProjectSection>
      </div>
    </div>
  );
}
