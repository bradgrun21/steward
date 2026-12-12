import fs from "node:fs";
import path from "node:path";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import * as schema from "./schema";

export type DB = PgliteDatabase<typeof schema>;

// Local development and single-server installs use PGlite, a real Postgres
// engine that runs inside the app and stores its files in ./data/pg.
// Set DATABASE_URL to use a hosted Postgres (e.g. Supabase) instead; the
// schema and queries are identical.

const g = globalThis as unknown as { __stewardDb?: Promise<DB> };

export const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), "data");
const MIGRATIONS = path.join(process.cwd(), "drizzle");

async function init(): Promise<DB> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const postgres = (await import("postgres")).default;
    const db = drizzle(postgres(url, { max: 10 }), { schema });
    await migrate(db, { migrationsFolder: MIGRATIONS });
    return db as unknown as DB;
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const dir = path.join(DATA_DIR, "pg");
  fs.mkdirSync(dir, { recursive: true });
  const db = drizzle(new PGlite(dir), { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return db;
}

export function getDb(): Promise<DB> {
  return (g.__stewardDb ??= init());
}

export { schema };
