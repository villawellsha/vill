"use client";

import "leaflet/dist/leaflet.css";

import { useEffect, useRef } from "react";
import type { MapPoint } from "@/lib/listings/present";

/**
 * A map of listings: Leaflet with OpenStreetMap tiles. No API key, no account
 * and no tracking script. The only requests are for map tile images, to
 * tile.openstreetmap.org, and only on pages that show a map.
 *
 * This file is loaded only through map-loader.tsx, so Leaflet and its
 * stylesheet are not part of any page that has no map. Everything on the map
 * is also in the list beside it; the map adds nothing a visitor cannot reach
 * without it.
 */
export default function ListingsMap({ points }: { points: MapPoint[] }) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    let remove: (() => void) | undefined;

    void import("leaflet").then((module) => {
      const L = module.default ?? module;
      if (cancelled || !container.current || points.length === 0) return;
      const map = L.map(container.current, { scrollWheelZoom: false });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);

      for (const point of points) {
        // Built as elements, never as an HTML string: listing names are typed by staff.
        const popup = document.createElement("div");
        const link = document.createElement("a");
        link.href = point.href;
        link.textContent = point.title;
        const detail = document.createElement("div");
        detail.textContent = point.detail;
        popup.append(link, detail);
        L.circleMarker([point.latitude, point.longitude], { radius: 9, color: "#0a4439", weight: 2, fillColor: "#0f5c4d", fillOpacity: 0.85 })
          .addTo(map)
          .bindPopup(popup);
      }

      if (points.length === 1) map.setView([points[0].latitude, points[0].longitude], 16);
      else map.fitBounds(L.latLngBounds(points.map((point) => [point.latitude, point.longitude] as [number, number])), { padding: [28, 28], maxZoom: 16 });
      remove = () => map.remove();
    });

    return () => {
      cancelled = true;
      remove?.();
    };
  }, [points]);

  return <div ref={container} role="region" aria-label="Map of the places listed" className="isolate h-72 w-full rounded-lg border border-line bg-wash sm:h-96" />;
}
