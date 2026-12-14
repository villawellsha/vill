"use client";

import Image from "next/image";
import * as React from "react";
import { OPTIMISED_HOSTS } from "@/lib/images";
import { cn } from "@/lib/utils";

function canOptimise(src: string): boolean {
  try {
    return OPTIMISED_HOSTS.includes(new URL(src).hostname);
  } catch {
    return false;
  }
}

/** The neutral stand-in shown when there is no picture or it fails to load. */
export function ImagePlaceholder({ className, label }: { className?: string; label?: string }) {
  return (
    <div
      role={label ? "img" : undefined}
      aria-label={label}
      data-placeholder
      className={cn("absolute inset-0 flex items-center justify-center bg-muted text-muted-foreground/60", className)}
    >
      <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M4 11.5 12 5l8 6.5" />
        <path d="M6.5 10v9h11v-9" />
        <path d="M12 19v-5c0-1.7 1.3-3 3-3 0 1.7-1.3 3-3 3" />
      </svg>
    </div>
  );
}

/**
 * Fills its (relatively positioned) parent with a picture. Unsplash pictures go
 * through next/image; any other address is shown as a plain image. A missing or
 * broken picture becomes a neutral placeholder instead of a broken-image icon.
 */
export function SafeImage({
  src,
  alt,
  sizes,
  priority = false,
  className,
  quality,
}: {
  src: string | null | undefined;
  alt: string;
  sizes: string;
  priority?: boolean;
  className?: string;
  quality?: number;
}) {
  const [failed, setFailed] = React.useState(false);
  const ref = React.useRef<HTMLImageElement>(null);

  // An image can fail before React attaches its error handler; catch that too.
  React.useEffect(() => {
    setFailed(false);
    const img = ref.current;
    if (img && img.complete && img.naturalWidth === 0) setFailed(true);
  }, [src]);

  if (!src || failed) return <ImagePlaceholder label={alt || undefined} />;
  if (canOptimise(src)) {
    return (
      <Image
        ref={ref}
        src={src}
        alt={alt}
        fill
        sizes={sizes}
        priority={priority}
        quality={quality}
        className={cn("object-cover", className)}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- hosts outside the optimiser's allow-list
    <img
      ref={ref}
      src={src}
      alt={alt}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      className={cn("absolute inset-0 h-full w-full object-cover", className)}
      onError={() => setFailed(true)}
    />
  );
}
