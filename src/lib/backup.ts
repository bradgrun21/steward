import { eq, getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { getDb, schema } from "@/db";
import type { Organization } from "@/db/schema";
import { readStored, storedFiles } from "./uploads";

// A backup is one zip file: data.json with every record that belongs to the
// organisation, and a files/ folder with every stored photo and document.
// Files are added one at a time so a large backup never sits in memory.

// Never leave the server: password hashes, sign-in link hashes, thermostat tokens.
const SKIP_TABLES = new Set(["owner_binding", "owner_records", "contractor_replies", "password_resets", "asana_connections", "asana_items", "event_messages"]);
const REDACT: Record<string, string[]> = {
  users: ["passwordHash"],
  invites: ["tokenHash"],
  integrations: ["accessToken", "refreshToken"],
};

export async function orgData(org: Organization) {
  const db = await getDb();
  const tables: Record<string, unknown[]> = {};
  for (const t of Object.values(schema)) {
    if (!is(t, PgTable) || !("orgId" in t)) continue;
    const name = getTableName(t);
    if (SKIP_TABLES.has(name)) continue;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows = (await db.select().from(t as any).where(eq((t as any).orgId, org.id))) as Record<string, unknown>[];
    for (const col of REDACT[name] ?? []) for (const r of rows) delete r[col];
    tables[name] = rows;
  }
  return { format: "steward-backup-1", madeAt: new Date().toISOString(), organization: { ...org, eventsToken: undefined }, tables };
}

// ---- a minimal zip writer (no compression; photos and PDFs are already compressed) ----

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

type Entry = { name: Buffer; crc: number; size: number; offset: number };

// The plain zip format tops out just under 4 GB and 65,535 files.
const MAX_BYTES = 3.9 * 1024 ** 3;
const MAX_FILES = 65_000;

export async function backupStream(org: Organization): Promise<ReadableStream<Uint8Array>> {
  const data = Buffer.from(JSON.stringify(await orgData(org), null, 1));
  const names = await storedFiles(org.id);
  const now = dosTime(new Date());
  const entries: Entry[] = [];
  const left: string[] = [];
  let offset = 0;
  let i = -1; // -1 = data.json, then the files, then the directory

  function local(name: string, body: Buffer): Buffer {
    const nm = Buffer.from(name);
    const h = Buffer.alloc(30);
    const crc = crc32(body);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0800, 6); // names are UTF-8
    h.writeUInt16LE(0, 8); // stored
    h.writeUInt16LE(now.time, 10);
    h.writeUInt16LE(now.date, 12);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(body.length, 18);
    h.writeUInt32LE(body.length, 22);
    h.writeUInt16LE(nm.length, 26);
    entries.push({ name: nm, crc, size: body.length, offset });
    const out = Buffer.concat([h, nm, body]);
    offset += out.length;
    return out;
  }

  function directory(): Buffer {
    const parts: Buffer[] = [];
    let size = 0;
    for (const e of entries) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(20, 4);
      h.writeUInt16LE(20, 6);
      h.writeUInt16LE(0x0800, 8);
      h.writeUInt16LE(0, 10);
      h.writeUInt16LE(now.time, 12);
      h.writeUInt16LE(now.date, 14);
      h.writeUInt32LE(e.crc, 16);
      h.writeUInt32LE(e.size, 20);
      h.writeUInt32LE(e.size, 24);
      h.writeUInt16LE(e.name.length, 28);
      h.writeUInt32LE(e.offset, 42);
      parts.push(h, e.name);
      size += 46 + e.name.length;
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(size, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, end]);
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (i === -1) {
        i = 0;
        controller.enqueue(new Uint8Array(local("data.json", data)));
        return;
      }
      while (i < names.length) {
        const name = names[i++];
        if (offset > MAX_BYTES || entries.length >= MAX_FILES) {
          left.push(name);
          continue;
        }
        const body = await readStored(org.id, name);
        if (!body) continue;
        controller.enqueue(new Uint8Array(local(`files/${name}`, body)));
        return;
      }
      if (left.length) {
        const note = `This backup reached the size limit of a zip file. These ${left.length} files are not in it:\n${left.join("\n")}\n`;
        controller.enqueue(new Uint8Array(local("FILES-LEFT-OUT.txt", Buffer.from(note))));
        left.length = 0;
        return;
      }
      controller.enqueue(new Uint8Array(directory()));
      controller.close();
    },
  });
}
