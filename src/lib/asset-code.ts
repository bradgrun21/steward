import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";

// No 0/O or 1/I/L, so codes can be read off a label and typed in.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export async function newAssetCode(): Promise<string> {
  const db = await getDb();
  for (;;) {
    const bytes = crypto.randomBytes(6);
    const code = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
    const taken = await db
      .select({ id: schema.assets.id })
      .from(schema.assets)
      .where(eq(schema.assets.code, code))
      .limit(1);
    if (!taken.length) return code;
  }
}
