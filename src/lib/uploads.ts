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

/** Saves one image that arrived as raw bytes (a texted photo). Returns null if it isn't an image we keep. */
export async function savePhotoBuffer(orgId: string, buf: Buffer): Promise<string | null> {
  if (buf.length === 0 || buf.length > MAX_BYTES) return null;
  const kind = sniff(buf);
  if (!kind) return null;
  const name = `${crypto.randomUUID()}.${kind.ext}`;
  const dir = path.join(UPLOAD_DIR, orgId);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, name), buf);
  return name;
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

// ---- documents (invoices, inspection reports, utility bills) ----

const DOC_MAX_BYTES = 15 * 1024 * 1024;
const DOC_MIME: Record<string, string> = { ...MIME, pdf: "application/pdf" };

export type StoredFile = { storedName: string; filename: string; mime: string; size: number };

/** Saves one PDF or image. Returns null when no file was chosen. */
export async function saveDocument(orgId: string, f: FormDataEntryValue | null): Promise<StoredFile | null> {
  if (!(f instanceof File) || f.size === 0) return null;
  if (f.size > DOC_MAX_BYTES) throw new Error("Files must be under 15 MB.");
  return saveDocumentBuffer(orgId, Buffer.from(await f.arrayBuffer()), f.name);
}

/** Saves a PDF or image that arrived some other way than a form, such as by email. */
export async function saveDocumentBuffer(orgId: string, buf: Buffer, name: string): Promise<StoredFile> {
  if (buf.length > DOC_MAX_BYTES) throw new Error("Files must be under 15 MB.");
  const kind = buf.subarray(0, 5).toString("ascii") === "%PDF-" ? { ext: "pdf", mime: "application/pdf" } : sniff(buf);
  if (!kind) throw new Error("Files must be a PDF or a JPEG, PNG or WebP image.");
  const storedName = `${crypto.randomUUID()}.${kind.ext}`;
  const dir = path.join(UPLOAD_DIR, orgId);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, storedName), buf);
  const filename = (name || `file.${kind.ext}`).replace(/[^\w .()-]/g, "_").slice(0, 120);
  return { storedName, filename, mime: kind.mime, size: buf.length };
}

export async function readDocument(orgId: string, storedName: string): Promise<{ data: Buffer; mime: string } | null> {
  if (!/^[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/.test(storedName)) return null;
  if (!/^[0-9a-f-]{36}$/.test(orgId)) return null;
  try {
    const data = await fs.readFile(path.join(UPLOAD_DIR, orgId, storedName));
    return { data, mime: DOC_MIME[storedName.split(".").pop()!] };
  } catch {
    return null;
  }
}

export function fileResponse(file: { data: Buffer; mime: string }, filename: string): Response {
  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.mime,
      "Content-Disposition": `inline; filename="${filename.replace(/[^\w .()-]/g, "_")}"`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      // an uploaded file must never run as a page from this site
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
}

/** True when a stored PDF or image with this name exists for the organisation. */
export async function documentExists(orgId: string, storedName: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/.test(storedName) || !/^[0-9a-f-]{36}$/.test(orgId)) return false;
  return fs.access(path.join(UPLOAD_DIR, orgId, storedName)).then(
    () => true,
    () => false,
  );
}

/** Deletes a stored file that nothing points at any more. */
export async function removeStored(orgId: string, storedName: string): Promise<void> {
  if (!(await documentExists(orgId, storedName))) return;
  await fs.unlink(path.join(UPLOAD_DIR, orgId, storedName)).catch(() => {});
}

/** Every stored file name for an organisation, for the backup download. */
export async function storedFiles(orgId: string): Promise<string[]> {
  if (!/^[0-9a-f-]{36}$/.test(orgId)) return [];
  const names = await fs.readdir(path.join(UPLOAD_DIR, orgId)).catch(() => [] as string[]);
  return names.filter((n) => /^[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/.test(n)).sort();
}

export async function readStored(orgId: string, name: string): Promise<Buffer | null> {
  if (!/^[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/.test(name) || !/^[0-9a-f-]{36}$/.test(orgId)) return null;
  return fs.readFile(path.join(UPLOAD_DIR, orgId, name)).catch(() => null);
}

/** The extra photos a form says were already uploaded: only ones that are really this organisation's. */
export async function uploadedPhotos(orgId: string, fd: FormData, name = "morePhotos"): Promise<string[]> {
  const out: string[] = [];
  for (const v of fd.getAll(name).map(String).slice(0, 8)) {
    if (/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(v) && !out.includes(v) && (await readPhoto(orgId, v))) out.push(v);
  }
  return out;
}
