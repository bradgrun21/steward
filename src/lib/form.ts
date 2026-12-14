import { headers } from "next/headers";

export type ActionState = { error?: string; ok?: string; link?: string } | undefined;

export function str(fd: FormData, key: string, max = 5000): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

export function optional(fd: FormData, key: string, max = 5000): string | null {
  return str(fd, key, max) || null;
}

export function int(fd: FormData, key: string): number | null {
  const v = str(fd, key).replace(/[$,\s]/g, "");
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n < 2_000_000_000 ? Math.round(n) : null;
}

/** A dollar amount as cents. "$1,180.50" → 118050. Null when blank or not a number. */
export function cents(fd: FormData, key: string): number | null {
  const v = str(fd, key).replace(/[$,\s]/g, "");
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n < 20_000_000 ? Math.round(n * 100) : null;
}

/**
 * Reads an "Active" checkbox that sits after a hidden "off" field. A form
 * without the field (adding something new) counts as on.
 */
export function stillOn(fd: FormData, key: string): boolean {
  return !fd.has(key) || fd.getAll(key).includes("on");
}

export function oneOf<T extends string>(fd: FormData, key: string, allowed: readonly T[], fallback: T): T {
  const v = str(fd, key) as T;
  return allowed.includes(v) ? v : fallback;
}

// Small in-memory limiter. Good enough for one server; replace with a shared
// store when running more than one instance.
const hits = new Map<string, number[]>();

export async function rateLimited(bucket: string, limit: number, windowMs: number): Promise<boolean> {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > limit;
}
