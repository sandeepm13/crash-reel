import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

/** Where the api service listens. The browser never sees this: it calls /api on the web origin. */
const API_ORIGIN = process.env.API_ORIGIN ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  // Docker: `next build` writes a self-contained server (.next/standalone) with only the files
  // it needs, so the image ships no full node_modules. The tracing root is the monorepo root,
  // because the app imports @blackbox/shared and packages are hoisted to the root node_modules.
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  cacheComponents: true,
  partialPrefetching: true,
  // One origin for page and api: the session cookie is first-party and the api's Origin check passes.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_ORIGIN}/api/:path*` }];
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
