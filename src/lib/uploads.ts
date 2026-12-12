import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { DATA_DIR } from "@/db";

// Photos are stored on local disk under data/uploads/<orgId>/. This module is
// the only place that knows that, so it can be swapped for cloud storage.

const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const MAX_BYTES = 10 * 1024 * 1024;

function sniff(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
    return { ext: "jpg", mime: "image/jpeg" };
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return { ext: "png", mime: "image/png" };
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP")
    return { ext: "webp", mime: "image/webp" };
  return null;
}

const MIME: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

/** Saves every image in the list and returns their stored names. Non-images are rejected. */
export async function savePhotos(orgId: string, files: FormDataEntryValue[], max = 4): Promise<string[]> {
  const saved: string[] = [];
  for (const f of files) {
    if (!(f instanceof File) || f.size === 0) continue;
    if (saved.length >= max) break;
    if (f.size > MAX_BYTES) throw new Error("Each photo must be under 10 MB.");
    const buf = Buffer.from(await f.arrayBuffer());
    const kind = sniff(buf);
    if (!kind) throw new Error("Photos must be JPEG, PNG or WebP images.");
    const name = `${crypto.randomUUID()}.${kind.ext}`;
    const dir = path.join(UPLOAD_DIR, orgId);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), buf);
    saved.push(name);
  }
  return saved;
}

export async function readPhoto(orgId: string, name: string): Promise<{ data: Buffer; mime: string } | null> {
  if (!/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(name)) return null;
  if (!/^[0-9a-f-]{36}$/.test(orgId)) return null;
  try {
    const data = await fs.readFile(path.join(UPLOAD_DIR, orgId, name));
    return { data, mime: MIME[name.split(".").pop()!] };
  } catch {
    return null;
  }
}
