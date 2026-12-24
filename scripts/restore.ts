// Brings a site back from the off-server storage, into a new, empty database.
//   npm run restore                    lists what the storage holds
//   npm run restore -- all             brings back every organisation's newest copy
//   npm run restore -- <id> [date]     brings back one organisation
// Needs the same BACKUP_S3_ settings as the site, plus its DATA_DIR and
// DATABASE_URL. Stop the site first. Nothing in the storage is changed.
import fs from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { DATA_DIR, getDb } from "@/db";
import { ROOT, listOffsite, readOffsite } from "@/lib/offsite";
import { restoreOrg, type RecordsCopy } from "@/lib/restore";

const KEY = /^steward\/([0-9a-f-]{36})\/(records|files)\/([\w.-]+)$/;

async function main() {
  const [which, date] = process.argv.slice(2);
  const orgs = new Map<string, { records: string[]; files: string[] }>();
  for (const key of (await listOffsite(ROOT)).keys()) {
    const [, id, kind, name] = key.match(KEY) ?? [];
    if (!id) continue;
    if (!orgs.has(id)) orgs.set(id, { records: [], files: [] });
    orgs.get(id)![kind as "records" | "files"].push(name);
  }
  if (!orgs.size) return console.log("The storage holds no Steward copies.");
  const load = async (id: string, day?: string) => {
    const days = orgs.get(id)!.records.sort();
    const name = day ? `${day}.json.gz` : days.at(-1);
    if (!name || !days.includes(name)) throw new Error(`No records copy for ${id}${day ? ` from ${day}` : ""}.`);
    return JSON.parse(gunzipSync(await readOffsite(`${ROOT}${id}/records/${name}`)).toString()) as RecordsCopy;
  };
  if (!which) {
    for (const [id, o] of orgs) console.log(`${id}  ${(await load(id)).organization.name}: ${o.files.length} files, records from ${o.records.map((r) => r.slice(0, 10)).join(", ")}`);
    return;
  }
  const chosen = which === "all" ? [...orgs.keys()] : [which];
  if (!chosen.every((id) => orgs.has(id))) throw new Error("That organisation isn't in the storage.");
  const copies = await Promise.all(chosen.map((id) => load(id, which === "all" ? undefined : date)));
  // the site administrator's own organisation first: other clients' records point at that person
  const home = (c: RecordsCopy) => (c.tables.users?.some((u) => u.siteAdmin) ? 0 : 1);
  copies.sort((a, b) => home(a) - home(b));
  const db = await getDb();
  for (const copy of copies) {
    const id = String(copy.organization.id);
    const { rows, skipped } = await restoreOrg(db, copy);
    const dir = path.join(DATA_DIR, "uploads", id);
    await fs.mkdir(dir, { recursive: true });
    const { files } = orgs.get(id)!;
    for (const name of files) await fs.writeFile(path.join(dir, name), await readOffsite(`${ROOT}${id}/files/${name}`));
    const missing = (copy.files ?? []).filter((f) => !files.includes(f));
    console.log(`${copy.organization.name}: ${rows} records and ${files.length} files, as of ${copy.madeAt}.`);
    if (skipped.length) console.log(`  Couldn't place: ${skipped.join(", ")}`);
    if (missing.length) console.log(`  ${missing.length} files listed in the records aren't in the storage.`);
  }
  console.log("Everyone needs to choose a new password with Forgot password, so set up email (RESEND_API_KEY, EMAIL_FROM, APP_URL) before starting the site. Reconnect thermostats and Asana in Settings, and send open invitations again.");
}

main().then(() => process.exit(0), (e) => {
  console.error((e as Error).message);
  process.exit(1);
});
