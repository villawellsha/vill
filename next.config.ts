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
    /**
     * On every page (build step 24): the browser must not guess file types,
     * no other site may show this one in a frame, an address that holds an id
     * is not passed on to other sites, and the page may use the device's
     * location (clocking in, when the setting is on) but not its microphone.
     */
    const everywhere = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "geolocation=(self), microphone=()" },
    ];
    return [
      { source: "/:path*", headers: everywhere },
      ...["/admin/hr", "/admin/hr/:path*", "/staff", "/staff/:path*"].map((source) => ({ source, headers: hrHeaders })),
    ];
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
