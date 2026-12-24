import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { DATA_DIR, getDb, schema } from "@/db";
import type { Organization } from "@/db/schema";
import { orgData } from "./backup";
import { keepDates } from "./backup-keep";
import { storedFiles } from "./uploads";

// Every night each organisation's records are written to one compressed file
// on the server's disk, and older copies are thinned out. This covers a bad
// delete, a bad import or a lost database. Photos and documents already live
// on that disk, so the nightly file lists them rather than copying them.
// src/lib/offsite.ts sends both to storage away from the server.

const DIR = path.join(DATA_DIR, "backups");
const ID = /^[0-9a-f-]{36}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const zip = promisify(gzip);
const unzip = promisify(gunzip);

export type BackupFile = { date: string; size: number; madeAt: Date };

const today = () => new Date().toISOString().slice(0, 10);

export async function listBackups(orgId: string): Promise<BackupFile[]> {
  if (!ID.test(orgId)) return [];
  const dir = path.join(DIR, orgId);
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((n) => /^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(n));
  const out: BackupFile[] = [];
  for (const n of names) {
    const st = await fs.stat(path.join(dir, n)).catch(() => null);
    if (st) out.push({ date: n.slice(0, 10), size: st.size, madeAt: st.mtime });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

export async function readBackup(orgId: string, date: string): Promise<Buffer | null> {
  if (!ID.test(orgId) || !DAY.test(date)) return null;
  return fs.readFile(path.join(DIR, orgId, `${date}.json.gz`)).catch(() => null);
}

/** Writes today's copy for one organisation, checks it reads back, and thins out old ones. */
export async function backupOrg(org: Organization): Promise<BackupFile> {
  const data = { ...(await orgData(org)), files: await storedFiles(org.id) };
  const packed = await zip(Buffer.from(JSON.stringify(data)));
  // a copy that can't be read back is worse than none: prove it before keeping it
  const back = JSON.parse((await unzip(packed)).toString()) as { tables: Record<string, unknown[]> };
  for (const [name, rows] of Object.entries(data.tables)) {
    if (back.tables[name]?.length !== rows.length) throw new Error(`Backup check failed on ${name}`);
  }
  const dir = path.join(DIR, org.id);
  await fs.mkdir(dir, { recursive: true });
  const date = today();
  const file = path.join(dir, `${date}.json.gz`);
  await fs.writeFile(`${file}.tmp`, packed);
  await fs.rename(`${file}.tmp`, file);
  const all = await listBackups(org.id);
  const keep = keepDates(all.map((b) => b.date), date);
  for (const b of all) if (!keep.has(b.date)) await fs.rm(path.join(dir, `${b.date}.json.gz`), { force: true });
  return { date, size: packed.length, madeAt: new Date() };
}

/**
 * Makes today's copy for every organisation that doesn't have one yet, or, with
 * `hourly`, whose copy is nearly an hour old: the off-server storage then never
 * lags by more than that. Earlier days aren't touched. Returns what went wrong.
 */
export async function backupsIfDue(hourly = false): Promise<string[]> {
  const db = await getDb();
  const problems: string[] = [];
  const orgs = await db.select().from(schema.organizations);
  const date = today();
  for (const org of orgs) {
    try {
      const made = (await listBackups(org.id)).find((b) => b.date === date)?.madeAt;
      if (made && !(hourly && Date.now() - made.getTime() > 50 * 60_000)) continue;
      await backupOrg(org);
    } catch (e) {
      console.error(`Automatic backup failed for ${org.slug}:`, e);
      problems.push(`${org.name}: ${(e as Error).message}`);
    }
  }
  return problems;
}
