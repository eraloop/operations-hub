import { readdirSync } from "node:fs";
import path from "node:path";

import type { NextConfig } from "next";

/** The latest database migration this build is made with (/api/health compares the database with it). */
const schemaVersion =
  readdirSync(path.join(process.cwd(), "supabase", "migrations"))
    .filter((file) => /^\d+_[\w-]+\.sql$/.test(file))
    .sort()
    .at(-1)
    ?.split("_")[0] ?? "";

/**
 * Sent with every response. No page is meant to be shown inside another
 * site's frame (clickjacking), sniffed as another content type, or to leak
 * its full URL to other sites.
 */
const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // The camera for our own pages: visit photos are taken with the phone's camera.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  // `npm run dev` on a computer, opened from a phone on the same Wi-Fi (http://192.168.…:3000).
  // Development only: the deployed app ignores it.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.*.*.*", "*.local"],
  poweredByHeader: false,
  // The commit is given by the release (--build-env) or by Vercel's own deploys.
  env: { HUB_SCHEMA_VERSION: schemaVersion, HUB_COMMIT: process.env.HUB_COMMIT ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "" },
  // What actions are called with may be secret (passwords, access tokens, codes).
  logging: { serverFunctions: false },
  headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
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
