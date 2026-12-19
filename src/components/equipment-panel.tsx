import Link from "next/link";
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Asset } from "@/db/schema";
import { identity, invoicePrice, mentions } from "@/lib/equipment";
import { dollars } from "@/lib/money";
import { ResearchControls, Review } from "./equipment-research";
import { Card } from "./ui";

export async function EquipmentPanel({ asset, invoices }: { asset: Asset; invoices: boolean }) {
  const { id, name, manufacturer, model, orgId } = asset;
  const db = await getDb();
  const { equipmentResearch: r, invoiceLines: l, workOrders: w } = schema;
  const history = await db
    .select()
    .from(r)
    .where(and(eq(r.orgId, orgId), eq(r.assetId, id), eq(r.identity, identity(asset))))
    .orderBy(desc(r.createdAt));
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
    <Card className="p-4 text-sm space-y-3">
      <h2 className="text-base font-semibold">Equipment research</h2>
      <p className="text-slate-600">
        Equipment only · USD per unit. Excludes labor, installation, freight, permits and taxes. Saved research leaves
        recorded costs unchanged.
      </p>
      {invoices && (
        <details open={!!candidates.length}>
          <summary className="cursor-pointer font-medium">Possible invoice matches ({candidates.length})</summary>
          {candidates.length === 0 && (
            <p className="py-2">No eligible invoice line with this model and a unit price.</p>
          )}
          {candidates.map(({ line, date, number, cents, serial }) => (
            <Link
              target="_blank"
              className="block py-2 border-t border-slate-100"
              key={line.id}
              href={`/work-orders/${line.workOrderId}`}
            >
              <strong>{dollars(cents)}</strong> · {serial ? "Serial and model" : "Model only"} · {date}
              <p>{line.description}</p>
              <span className="underline text-brand">Check work order #{number} ↗</span>
            </Link>
          ))}
        </details>
      )}
      <ResearchControls
        key={id}
        units={[{ id, name, model, manufacturer }]}
        enabled={!!process.env.ANTHROPIC_API_KEY}
      />
      {history.map((run, i) => (
        <details key={run.id} open={i === 0} className="border-t border-slate-100 pt-3">
          <summary className="cursor-pointer font-semibold">
            {run.createdAt.toISOString().slice(0, 10)} · {run.findings.length} findings · {run.approved.length} saved
          </summary>
          <Review id={id} runId={run.id} rows={run.findings} approved={run.approved} />
        </details>
      ))}
    </Card>
  );
}
