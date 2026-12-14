import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingRoot: __dirname,
  // Database drivers stay out of the bundle: PGlite loads its own WASM files, and both are server-only.
  serverExternalPackages: ["@electric-sql/pglite", "postgres"],
  experimental: {
    // Attendance CSV files are sent to a server action.
    serverActions: { bodySizeLimit: "5mb" },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex" }],
      },
    ];
  },
};

export default nextConfig;
