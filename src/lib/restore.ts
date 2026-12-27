import { eq, getTableName, inArray, is } from "drizzle-orm";
import { PgTable, getTableConfig, type PgColumn } from "drizzle-orm/pg-core";
import { schema, type DB } from "@/db";

// Puts one organisation's records copy back into a database. Used by
// scripts/restore.ts on a new, empty site.

type Row = Record<string, unknown>;
export type RecordsCopy = { format: string; madeAt: string; organization: Row; tables: Record<string, Row[]>; files?: string[] };

// Links to sign in or connect with are left out of a copy, so these can't come back
const LEFT_OUT = new Set(["owner_binding", "owner_records", "invites", "integrations"]);

const all = Object.values(schema).filter((t) => is(t, PgTable)) as PgTable[];

/** Tables with the ones they point at first. */
function inOrder(): PgTable[] {
  const out: PgTable[] = [];
  const seen = new Set<PgTable>();
  const visit = (t: PgTable) => {
    if (seen.has(t)) return;
    seen.add(t);
    for (const f of getTableConfig(t).foreignKeys) visit(f.reference().foreignTable);
    out.push(t);
  };
  all.forEach(visit);
  return out;
}

const field = (t: PgTable, c: PgColumn) => Object.entries(t).find(([, v]) => v === c)![0];

export async function restoreOrg(db: DB, copy: RecordsCopy): Promise<{ rows: number; skipped: string[] }> {
  if (copy.format !== "steward-backup-1") throw new Error("This isn't a Steward records copy.");
  const { organizations } = schema;
  const id = String(copy.organization.id);
  const skipped: string[] = [];
  let rows = 0;
  await db.transaction(async (tx) => {
    if ((await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, id))).length)
      throw new Error("This organisation is already in the database. Restore only into a new, empty site.");
    const done = new Set<PgTable>();
    for (const t of inOrder()) {
      const name = getTableName(t);
      const source = t === organizations ? [copy.organization] : LEFT_OUT.has(name) ? [] : (copy.tables[name] ?? []);
      const cols = Object.entries(t).filter(([, c]) => c && typeof c === "object" && "columnType" in c) as [string, PgColumn][];
      const links = getTableConfig(t).foreignKeys.flatMap((f) => {
        const r = f.reference();
        return r.columns.length === 1 ? [{ key: field(t, r.columns[0]), col: r.columns[0], to: r.foreignTable, toCol: r.foreignColumns[0] }] : [];
      });
      let ready: Row[] = source.map((r) => {
        const row: Row = {};
        for (const [k, c] of cols) if (r[k] !== undefined) row[k] = c.dataType === "date" && typeof r[k] === "string" ? new Date(r[k] as string) : r[k];
        // passwords aren't in a copy: nobody can sign in until they choose a new one
        if (t === schema.users) row.passwordHash = "restored";
        return row;
      });
      // links to a table that comes later, or to this one, are filled in afterwards
      const later: { row: Row; key: string; value: unknown }[] = [];
      for (const l of links) {
        const wanted = [...new Set(ready.map((r) => r[l.key]).filter((v) => v !== null && v !== undefined))];
        if (!wanted.length) continue;
        if (!done.has(l.to)) {
          for (const row of ready) if (row[l.key] != null) {
            later.push({ row, key: l.key, value: row[l.key] });
            row[l.key] = null;
          }
          continue;
        }
        const have = new Set<unknown>();
        for (let i = 0; i < wanted.length; i += 500)
          for (const r of await tx.select({ v: l.toCol }).from(l.to).where(inArray(l.toCol, wanted.slice(i, i + 500)))) have.add(r.v);
        // it points at someone in another organisation (the site administrator, say) who isn't here
        const lost = ready.filter((r) => r[l.key] != null && !have.has(r[l.key]));
        if (l.col.notNull) {
          if (lost.length) skipped.push(`${lost.length} from ${name}`);
          ready = ready.filter((r) => !lost.includes(r));
        } else for (const r of lost) r[l.key] = null;
      }
      for (let i = 0; i < ready.length; i += 200) await tx.insert(t).values(ready.slice(i, i + 200) as never);
      const idCol = cols.find(([k]) => k === "id")?.[1];
      for (const { row, key, value } of later) {
        const l = links.find((x) => x.key === key)!;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (idCol && (await tx.select({ v: l.toCol }).from(l.to).where(eq(l.toCol, value as any))).length) await tx.update(t).set({ [key]: value } as never).where(eq(idCol, row.id as any));
      }
      rows += ready.length;
      done.add(t);
    }
  });
  return { rows, skipped };
}
