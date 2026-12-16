import { createHash } from "node:crypto";
import type { NextConfig } from "next";

// Each build normally gets new IDs for its save buttons, so a page left open
// while an update goes out can no longer save. Deriving the key from a secret
// that stays the same between builds keeps open pages working.
if (!process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY && process.env.SESSION_SECRET) {
  process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY = createHash("sha256").update(`server-actions:${process.env.SESSION_SECRET}`).digest("base64");
}

const nextConfig: NextConfig = {
  // PGlite (the embedded Postgres used when DATABASE_URL is not set) ships
  // WASM files that must be loaded from node_modules, not bundled.
  serverExternalPackages: ["@electric-sql/pglite"],
  // Every page is built per request, so the in-memory page cache only costs memory.
  cacheMaxMemorySize: 0,
  experimental: {
    serverActions: {
      // Photos are downsized in the browser first, but allow headroom.
      bodySizeLimit: "20mb",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
