import type { MetadataRoute } from "next";
import { listPackages } from "@/lib/repo/packages";
import { siteUrl } from "@/lib/seo";

export const dynamic = "force-dynamic";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  const pages = ["", "/packages", "/book", "/gallery", "/contact", "/consultation", "/quote"];
  return [
    ...pages.map((p) => ({ url: `${base}${p}`, changeFrequency: "weekly" as const, priority: p === "" ? 1 : 0.7 })),
    ...listPackages({ activeOnly: true }).map((p) => ({
      url: `${base}/packages/${p.slug}`,
      changeFrequency: "weekly" as const,
      priority: 0.8,
    })),
  ];
}
