import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  /**
   * HR pages and staff self-service show personal data (SPEC §7): never
   * stored by a browser or a proxy, never indexed. The layouts of both areas
   * also set `robots: noindex`.
   */
  async headers() {
    const hrHeaders = [
      { key: "Cache-Control", value: "private, no-store" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
    ];
    return ["/admin/hr", "/admin/hr/:path*", "/staff", "/staff/:path*"].map((source) => ({ source, headers: hrHeaders }));
  },
  turbopack: {
    // This app is its own repository; do not let a lockfile higher up be taken as the root.
    root: path.resolve(__dirname),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
