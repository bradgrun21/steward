import crypto from "node:crypto";

// The pure parts of receiving invoices by email: the address each organisation
// forwards to, and checking that a delivery really came from the mail service.

/** Duplicate copies of one route are fine. Never choose between two clients. */
export function tokenFrom(addresses: string[], domain?: string): string | null {
  const tokens = new Set<string>();
  for (const address of addresses) {
    const match = /^bills-([a-z0-9]{12})@([^@<>\s,]+)$/.exec(plainAddress(address));
    if (match && (domain === undefined || match[2] === domain.trim().toLowerCase())) tokens.add(match[1]);
  }
  return tokens.size === 1 ? [...tokens][0] : null;
}

export function newToken(): string {
  const letters = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from(crypto.randomBytes(12), (b) => letters[b % letters.length]).join("");
}

/** Just the address out of `Name <someone@example.com>`. */
export function plainAddress(from: string): string {
  const m = /<([^>]+)>/.exec(from);
  return (m ? m[1] : from).trim().toLowerCase().slice(0, 200);
}

/**
 * True when a webhook delivery is signed with our secret (the Svix scheme the
 * mail service uses) and is no more than five minutes old.
 */
export function validSignature(secret: string, headers: { id: string | null; timestamp: string | null; signature: string | null }, body: string, now = Date.now()): boolean {
  const { id, timestamp, signature } = headers;
  if (!secret || !id || !timestamp || !signature) return false;
  const at = Number(timestamp) * 1000;
  if (!Number.isFinite(at) || Math.abs(now - at) > 5 * 60 * 1000) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const want = crypto.createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  return signature.split(" ").some((part) => {
    const [version, sig] = part.split(",");
    if (version !== "v1" || !sig) return false;
    const got = Buffer.from(sig, "base64");
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  });
}

/** Whether an attachment is worth keeping: a PDF, or a picture big enough not to be a logo in a signature. */
export function worthKeeping(a: { content_type?: string | null; size?: number | null; content_disposition?: string | null; filename?: string | null }): boolean {
  const type = (a.content_type ?? "").toLowerCase();
  const name = (a.filename ?? "").toLowerCase();
  const size = a.size ?? 0;
  if (size > 15 * 1024 * 1024) return false;
  if (type === "application/pdf" || name.endsWith(".pdf")) return true;
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return false;
  return size >= (a.content_disposition === "inline" ? 150_000 : 30_000);
}
