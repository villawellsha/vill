import type { NextConfig } from "next";

const noindex = [{ key: "X-Robots-Tag", value: "noindex" }];

const nextConfig: NextConfig = {
  outputFileTracingRoot: __dirname,
  images: { formats: ["image/avif", "image/webp"] },
  async headers() {
    return [
      { source: "/admin", headers: noindex },
      { source: "/admin/:path*", headers: noindex },
      { source: "/booking/:path*", headers: noindex },
    ];
  },
};

export default nextConfig;
