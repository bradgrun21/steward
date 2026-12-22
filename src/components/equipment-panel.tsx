import { GroupSummary } from "@/components/nested-list";
import Link from "next/link";
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Asset } from "@/db/schema";
import { identity, invoicePrice, mentions } from "@/lib/equipment";
import { dollars } from "@/lib/money";
import { ResearchControls, Review } from "./equipment-research";

export async function EquipmentPanel({ asset, invoices }: { asset: Asset; invoices: boolean }) {
  const { id, name, manufacturer, model, orgId } = asset;
  const db = await getDb();
  const { equipmentResearch: r, invoiceLines: l, workOrders: w } = schema;
  const allRuns = await db
    .select()
    .from(r)
    .where(and(eq(r.orgId, orgId), eq(r.assetId, id)))
    .orderBy(desc(r.createdAt));
  const history = allRuns.filter((h) => h.identity === identity(asset));
  const older = allRuns.filter((h) => h.identity !== identity(asset));
  const latest = history.find((h) => h.findings.some((f) => f.price));
  const key = model?.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const candidates =
    invoices && model && key && key.length >= 3
      ? (
          await db
            .select({ line: l, number: w.number, date: w.invoiceDate })
            .from(l)
            .innerJoin(w, and(eq(w.id, l.workOrderId), eq(w.orgId, orgId)))
            .where(
              and(
                eq(l.orgId, orgId),
                eq(l.priceSkipped, false),
                sql`strpos(regexp_replace(upper(${l.description} || ' ' || coalesce(${l.detail}, '')), '[^A-Z0-9]', '', 'g'), ${key}) > 0`,
              ),
            )
            .orderBy(w.invoiceDate)
        )
          .flatMap(({ line, number, date }) => {
            const cents = invoicePrice(line, model);
            if (!cents) return [];
            const serial = mentions(line.description + " " + (line.detail ?? ""), asset.serialNumber);
            return [{ line, number, date, cents, serial }];
          })
          .sort((a, b) => Number(b.serial) - Number(a.serial))
      : [];
  return (
    <div className="st-tree text-sm">
      {latest && (
        <p className="border-b border-slate-100 px-4 py-3 font-medium text-brand">
          Last pricing research · {latest.createdAt.toISOString().slice(0, 10)}
        </p>
      )}
      {invoices && candidates.length > 0 && (
        <details className="st-branch">
          <GroupSummary icon="expenses" title="Invoice matches to check" count={candidates.length} />
          <div className="st-contents divide-y divide-slate-100 px-4 py-2">
            {candidates.map(({ line, date, number, cents, serial }) => (
              <Link
                target="_blank"
                className="block py-2"
                key={line.id}
                href={`/work-orders/${line.workOrderId}`}
              >
                <strong>{dollars(cents)}</strong> · {serial ? "Serial and model" : "Model only"} · {date}
                <p>{line.description}</p>
                <span className="underline text-brand">Check work order #{number} ↗</span>
              </Link>
            ))}
          </div>
        </details>
      )}
      <ResearchControls
        grouped
        key={id}
        units={[{ id, name, model, manufacturer }]}
        enabled={!!process.env.ANTHROPIC_API_KEY}
      />
      {history.map((run, i) => (
        <details
          key={run.id}
          open={i === 0 && !asset.appliedResearch.some((a) => a.run === run.id)}
          className="st-branch"
        >
          <GroupSummary
            icon="calendar"
            title={run.createdAt.toISOString().slice(0, 10)}
            summary={`${run.findings.length} findings · ${run.approved.length} saved`}
          />
          <div className="st-contents p-4">
            <Review
              id={id}
              runId={run.id}
              rows={run.findings}
              approved={run.approved}
              original={asset.estimatedOriginalCents}
              replacement={asset.replacementCost}
            />
          </div>
        </details>
      ))}
      {older.length > 0 && (
        <details className="st-branch">
          <GroupSummary icon="clock" title="Earlier equipment details" summary={`${older.length} searches`} />
          <div className="st-contents px-4 py-2">
            <p className="my-2 text-slate-600">
              The make, model, serial or installation date changed. These results are read-only.
            </p>
            {older.map((run) => (
              <details key={run.id} className="st-child">
                <GroupSummary
                  nested
                  icon="calendar"
                  title={run.createdAt.toISOString().slice(0, 10)}
                  summary={`${run.findings.length} findings`}
                />
                <div className="st-contents px-3">
                  {run.findings.map((f, j) => (
                    <a className="block py-2 text-brand underline" href={f.url} target="_blank" rel="noreferrer" key={j}>
                      {f.price ? f.price.period + " " + dollars(f.price.cents) : f.topic} · {f.note}
                    </a>
                  ))}
                </div>
              </details>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
