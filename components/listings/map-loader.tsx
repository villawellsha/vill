"use client";

import dynamic from "next/dynamic";
import type { MapPoint } from "@/lib/listings/present";

// Browser only, and fetched only when a page actually renders a map.
const ListingsMap = dynamic(() => import("./listings-map"), {
  ssr: false,
  loading: () => (
    <div role="status" className="flex h-72 w-full items-center justify-center rounded-lg border border-line bg-wash text-sm text-muted sm:h-96">
      Loading the map…
    </div>
  ),
});

export function MapLoader({ points }: { points: MapPoint[] }) {
  if (points.length === 0) return null;
  return <ListingsMap points={points} />;
}
