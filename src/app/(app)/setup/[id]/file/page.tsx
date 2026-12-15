import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { fileWalk } from "@/app/actions/setup-walk";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireSiteAdmin } from "@/lib/auth";
import { checklist, looseEnds, type Answer } from "@/lib/checklist";
import { describeInterval, formatDate, todayIn } from "@/lib/dates";
import { filePlan, NOTHING_FILED } from "@/lib/setup-file";

export const metadata = { title: "Review and file" };

const { walkthroughs, walkAnswers, locations } = schema;

function Row({ name, value, filed, checked = true, children }: { name: string; value: string; filed: boolean; checked?: boolean; children: React.ReactNode }) {
  return (
    <label data-row={name} data-filed={filed || undefined} className="flex items-start gap-3 px-4 py-3">
      {filed ? (
        <span className="mt-0.5 w-5 shrink-0 text-center font-bold text-emerald-700" aria-label="Already filed">✓</span>
      ) : (
        <input type="checkbox" name={name} value={value} defaultChecked={checked} className="mt-0.5 h-5 w-5 shrink-0" />
      )}
      <span className={`min-w-0 text-sm ${filed ? "text-slate-500" : "text-slate-800"}`}>{children}</span>
    </label>
  );
}

function Group({ title, hint, count, children }: { title: string; hint: string; count: number; children: React.ReactNode }) {
  return (
    <section className="mb-6">
      <h2 className="text-lg font-bold text-slate-900">
        {title} <span className="font-normal text-slate-500">({count})</span>
      </h2>
      <p className="mb-2 text-sm text-slate-600">{hint}</p>
      {count ? <Card className="divide-y divide-slate-100 overflow-hidden">{children}</Card> : <p className="text-sm text-slate-500">Nothing here from this walk.</p>}
    </section>
  );
}

export default async function FileWalkPage({ params }: { params: Promise<{ id: string }> }) {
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
  const features = site?.features ?? [];
  const today = todayIn(org.timezone);
  const filed = { ...NOTHING_FILED, ...walk.filed };
  const plan = filePlan(list, features, walk.skippedSections, answers, filed, today);
  const ends = looseEnds(list, features, walk.skippedSections, answers).length;
  const left = [...plan.assets, ...plan.tasks, ...plan.findings].filter((x) => !x.filed).length;
  const done = [...plan.assets, ...plan.tasks, ...plan.findings].length - left;
  const filedFindings = plan.findings.filter((f) => f.filed).length;

  return (
    <>
      <PageHeader
        title="Review and file"
        subtitle={`${site?.name ?? walk.name} · ${org.name}`}
        back={{ href: `/setup/${walk.id}`, label: "Back to the walk" }}
      />
      <p className="mb-4 max-w-2xl text-sm text-slate-700">
        This puts what you recorded into the rest of Steward. Untick anything you don&apos;t want. You can come back and file again after
        adding more: anything already filed is left alone.
      </p>
      {ends > 0 && (
        <p className="mb-4 max-w-2xl rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-ends-warning>
          {ends} thing{ends === 1 ? " is" : "s are"} still marked to find out later.{" "}
          <Link href={`/setup/${walk.id}/loose-ends`} className="font-semibold underline">Fill them in first</Link> if you can. A task whose last
          date is unknown is filed as due today.
        </p>
      )}
      {done > 0 && (
        <p className="mb-4 max-w-2xl rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900" data-filed-summary>
          Already filed from this walk: {done}. See them in{" "}
          <Link href="/assets" className="font-semibold underline">Assets</Link>,{" "}
          <Link href="/maintenance" className="font-semibold underline">Maintenance</Link>,{" "}
          <Link href="/compliance" className="font-semibold underline">Compliance</Link>
          {filedFindings > 0 && (
            <>
              {" "}and the{" "}
              <Link href={`/walkthroughs/${walk.id}`} className="font-semibold underline">findings to decide on</Link>
            </>
          )}
          .
        </p>
      )}

      <ActionForm action={fileWalk.bind(null, walk.id)}>
        <Group title="Assets" hint="Equipment you logged. A unit whose serial number is already in Assets is matched, not added twice." count={plan.assets.length}>
          {plan.assets.map((a) => (
            <Row key={a.key} name="asset" value={a.key} filed={a.filed}>
              <span className="font-semibold">{a.name}</span> <span className="text-slate-500">· {a.category}</span>
              <span className="block text-slate-600">
                {[a.manufacturer, a.model, a.serialNumber ? `Serial ${a.serialNumber}` : "No serial number"].filter(Boolean).join(" · ")}
              </span>
            </Row>
          ))}
        </Group>

        <Group
          title="Recurring tasks"
          hint="Inspections and upkeep, with the next due date worked out from when each was last done. Ones required by code go on Compliance; the rest on Maintenance."
          count={plan.tasks.length}
        >
          {plan.tasks.map((t) => (
            <Row key={t.key} name="task" value={t.key} filed={t.filed} checked={!t.optional}>
              <span className="font-semibold">{t.title}</span>{" "}
              <span className="text-slate-500">· {describeInterval(t.intervalValue, t.intervalUnit)} · {t.compliance ? "Compliance" : "Maintenance"}</span>
              <span className="block text-slate-600">
                {t.dateUnknown ? (
                  <span className="font-medium text-amber-800">Last date unknown, so it is due today</span>
                ) : (
                  <>Next due {formatDate(t.nextDueDate)}{t.nextDueDate < today ? " (overdue)" : ""}</>
                )}
                {t.optional && " · Only for some buildings, so it starts unticked"}
              </span>
            </Row>
          ))}
        </Group>

        <Group title="Findings" hint="Everything you marked Fail. Once filed, you decide on each one: work order, in-house, or wait." count={plan.findings.length}>
          {plan.findings.map((f) => (
            <Row key={f.key} name="finding" value={f.key} filed={f.filed}>
              {f.note}
              <span className="block text-slate-500">
                {[f.priority && f.priority !== "normal" ? `${f.priority.charAt(0).toUpperCase()}${f.priority.slice(1)} priority` : null, f.photos.length ? `${f.photos.length} photo${f.photos.length === 1 ? "" : "s"}` : null]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </Row>
          ))}
        </Group>

        {left > 0 ? (
          <Submit className="!py-3">File what&apos;s ticked</Submit>
        ) : (
          <p className="text-sm font-medium text-slate-600">Everything from this walk is filed.</p>
        )}
      </ActionForm>
    </>
  );
}
