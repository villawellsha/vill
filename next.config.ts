import type { NextConfig } from "next";

const noindex = [{ key: "X-Robots-Tag", value: "noindex" }];

const nextConfig: NextConfig = {
  outputFileTracingRoot: __dirname,
  // PGlite (local development database) loads its own WASM files: keep it out of the bundle.
  serverExternalPackages: ["@electric-sql/pglite", "postgres"],
  // A short list of widths keeps each srcset (and the page) small.
  images: { formats: ["image/avif", "image/webp"], deviceSizes: [420, 640, 828, 1200, 1920], imageSizes: [128, 256] },
  async headers() {
    return [
      { source: "/admin", headers: noindex },
      { source: "/admin/:path*", headers: noindex },
      { source: "/booking/:path*", headers: noindex },
    ];
  },
};

export default nextConfig;
