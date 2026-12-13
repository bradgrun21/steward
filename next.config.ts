import type { NextConfig } from "next";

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
