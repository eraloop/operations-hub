import type { NextConfig } from "next";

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
