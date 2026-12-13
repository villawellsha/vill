"use client";

import { useState } from "react";
import { PinIcon } from "./Icons";

/** The map is only requested from Google after the visitor asks for it. */
export function MapEmbed({ address, mapsUrl }: { address: string; mapsUrl: string }) {
  const [shown, setShown] = useState(false);
  const embedUrl = `https://www.google.com/maps?q=${encodeURIComponent(address)}&output=embed`;

  return (
    <div>
      <div className="relative aspect-[4/3] overflow-hidden rounded-card border border-line bg-sunken">
        {shown ? (
          <iframe
            src={embedUrl}
            title={`Map showing ${address}`}
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            className="absolute inset-0 size-full border-0"
          />
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
            <PinIcon className="size-8 text-accent" />
            <button type="button" className="btn btn-secondary bg-surface" onClick={() => setShown(true)}>
              Show map
            </button>
          </div>
        )}
      </div>
      {mapsUrl && (
        <a
          href={mapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="link mt-2 inline-flex min-h-11 items-center"
        >
          Open in Google Maps
        </a>
      )}
    </div>
  );
}
