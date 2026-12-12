import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "@/db";

let cached: string | undefined;

/** The server's master secret: signs login cookies and encrypts stored tokens. */
export function appSecret(): string {
  if (cached) return cached;
  let value = process.env.SESSION_SECRET;
  if (!value) {
    if (process.env.NODE_ENV === "production" && process.env.DATABASE_URL) {
      throw new Error("SESSION_SECRET must be set in production");
    }
    // Single-server installs: keep a generated secret next to the database.
    const file = path.join(DATA_DIR, "session-secret");
    if (fs.existsSync(file)) {
      value = fs.readFileSync(file, "utf8").trim();
    } else {
      value = crypto.randomBytes(32).toString("hex");
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(file, value, { mode: 0o600 });
    }
  }
  cached = value;
  return value;
}
