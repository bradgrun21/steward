import crypto from "node:crypto";
import { getDb, schema } from "@/db";
import { listBackups, readBackup } from "./auto-backup";
import { readStored, storedFiles } from "./uploads";

// The copy that leaves the server. Works with any S3-style storage
// (Cloudflare R2, Backblaze B2, Amazon S3). Every hour each organisation's
// records (one file a day) and any photo or document the storage doesn't have yet are
// sent there. Nothing is ever deleted from the storage, so a file removed here
// by mistake can still be found there. scripts/restore.ts reads it back.

type Storage = { endpoint: string; bucket: string; key: string; secret: string; region: string };

export const OFFSITE_VARS = ["BACKUP_S3_ENDPOINT", "BACKUP_S3_BUCKET", "BACKUP_S3_ACCESS_KEY_ID", "BACKUP_S3_SECRET_ACCESS_KEY"] as const;

const read = (name: string) => process.env[name]?.trim() || "";

/** The settings still to fill in. All of them means off-server copies are simply off. */
export function offsiteMissing(): string[] {
  return OFFSITE_VARS.filter((v) => !read(v));
}

/** True once anyone has started setting it up, so a half-finished setup is reported and not ignored. */
export const offsiteStarted = () => offsiteMissing().length < OFFSITE_VARS.length;

function storage(): Storage {
  const missing = offsiteMissing();
  if (missing.length) throw new Error(`Off-server storage isn't fully set up. Still missing: ${missing.join(", ")}.`);
  const endpoint = read("BACKUP_S3_ENDPOINT").replace(/\/+$/, "");
  if (!/^https:\/\/[^/]+$/.test(endpoint) && !/^http:\/\/localhost:\d+$/.test(endpoint))
    throw new Error("BACKUP_S3_ENDPOINT should look like https://… with nothing after the address, not even the bucket name.");
  return {
    endpoint,
    bucket: read("BACKUP_S3_BUCKET"),
    key: read("BACKUP_S3_ACCESS_KEY_ID"),
    secret: read("BACKUP_S3_SECRET_ACCESS_KEY"),
    region: read("BACKUP_S3_REGION") || "auto",
  };
}

const sha = (v: string | Buffer) => crypto.createHash("sha256").update(v).digest("hex");
const hmac = (key: string | Buffer, v: string) => crypto.createHmac("sha256", key).update(v).digest();
const enc = (v: string) => encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The signed headers S3-style storage asks for (AWS Signature Version 4). */
export function sign(method: string, url: URL, body: Buffer, s: Pick<Storage, "key" | "secret" | "region">, now = new Date()): Record<string, string> {
  const at = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const scope = `${at.slice(0, 8)}/${s.region}/s3/aws4_request`;
  const hash = sha(body);
  const names = "host;x-amz-content-sha256;x-amz-date";
  const request = [method, url.pathname, url.search.slice(1), `host:${url.host}`, `x-amz-content-sha256:${hash}`, `x-amz-date:${at}`, "", names, hash].join("\n");
  const signing = [at.slice(0, 8), s.region, "s3", "aws4_request"].reduce<string | Buffer>((k, v) => hmac(k, v), `AWS4${s.secret}`);
  const signature = crypto.createHmac("sha256", signing).update(["AWS4-HMAC-SHA256", at, scope, sha(request)].join("\n")).digest("hex");
  return {
    "x-amz-date": at,
    "x-amz-content-sha256": hash,
    Authorization: `AWS4-HMAC-SHA256 Credential=${s.key}/${scope}, SignedHeaders=${names}, Signature=${signature}`,
  };
}

async function call(method: "GET" | "PUT", key: string, query: Record<string, string> = {}, body: Buffer = Buffer.alloc(0)): Promise<Response> {
  const s = storage();
  const search = Object.keys(query).sort().map((k) => `${enc(k)}=${enc(query[k])}`).join("&");
  const url = new URL(`${s.endpoint}/${[s.bucket, ...key.split("/")].filter(Boolean).map(enc).join("/")}${search ? `?${search}` : ""}`);
  const res = await fetch(url, {
    method,
    headers: sign(method, url, body, s),
    body: method === "PUT" ? new Uint8Array(body) : undefined,
    signal: AbortSignal.timeout(120_000),
  });
  if (res.ok) return res;
  const code = (await res.text().catch(() => "")).match(/<Code>([^<]{1,60})<\/Code>/)?.[1];
  const why =
    res.status === 403 || res.status === 401
      ? "The storage refused the key. Check the key, its secret and that it may read and write this bucket."
      : res.status === 404
        ? "The storage couldn't find that bucket. Check BACKUP_S3_BUCKET."
        : "The off-server storage answered with an error.";
  throw new Error(`${why} (${res.status}${code ? ` ${code}` : ""})`);
}

const unescape = (v: string) => v.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[e]!);

type Remote = { size: number; at: Date };

/** Everything in the storage under a folder. */
export async function listOffsite(prefix: string): Promise<Map<string, Remote>> {
  const out = new Map<string, Remote>();
  let token = "";
  do {
    const xml = await (await call("GET", "", { "list-type": "2", prefix, ...(token ? { "continuation-token": token } : {}) })).text();
    if (!xml.includes("<ListBucketResult")) throw new Error("The off-server storage gave an answer that couldn't be read. Check BACKUP_S3_ENDPOINT.");
    for (const [, item] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const field = (name: string) => unescape(item.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1] ?? "");
      out.set(field("Key"), { size: Number(field("Size")), at: new Date(field("LastModified")) });
    }
    token = unescape(xml.match(/<NextContinuationToken>([^<]+)</)?.[1] ?? "");
  } while (token);
  return out;
}

export async function readOffsite(key: string): Promise<Buffer> {
  return Buffer.from(await (await call("GET", key)).arrayBuffer());
}

export const ROOT = "steward/";

/** Sends one organisation's records and every photo or document the storage lacks. Returns how many were sent. */
export async function offsiteOrg(orgId: string): Promise<number> {
  const home = `${ROOT}${orgId}/`;
  const there = await listOffsite(home);
  let sent = 0;
  for (const b of await listBackups(orgId)) {
    const key = `${home}records/${b.date}.json.gz`;
    const have = there.get(key);
    // today's copy can be remade during the day ("Back up now")
    if (have && have.size === b.size && have.at >= b.madeAt) continue;
    const body = await readBackup(orgId, b.date);
    if (!body) throw new Error(`The records copy from ${b.date} couldn't be read.`);
    await call("PUT", key, {}, body);
    sent++;
  }
  // a stored file never changes once it's saved, so having it is enough. One
  // unreadable file must not keep the rest from being copied.
  const unreadable: string[] = [];
  for (const name of await storedFiles(orgId)) {
    const key = `${home}files/${name}`;
    if (there.has(key)) continue;
    const body = await readStored(orgId, name);
    if (!body) {
      unreadable.push(name);
      continue;
    }
    await call("PUT", key, {}, body);
    sent++;
  }
  if (unreadable.length) throw new Error(`${unreadable.length} stored file${unreadable.length === 1 ? "" : "s"} couldn't be read, starting with ${unreadable[0]}.`);
  return sent;
}

/** Every organisation. Returns what went wrong; one organisation's trouble doesn't stop the others. */
export async function offsiteAll(): Promise<string[]> {
  storage();
  const db = await getDb();
  const problems: string[] = [];
  for (const org of await db.select({ id: schema.organizations.id, name: schema.organizations.name }).from(schema.organizations)) {
    try {
      await offsiteOrg(org.id);
    } catch (e) {
      problems.push(`${org.name}: ${(e as Error).message}`);
    }
  }
  return problems;
}
