import { getImageProps } from "next/image";
import { preload } from "react-dom";
import { OPTIMISED_HOSTS } from "@/lib/images";
import { cn } from "@/lib/utils";

function canOptimise(src: string): boolean {
  try {
    return OPTIMISED_HOSTS.includes(new URL(src).hostname);
  } catch {
    return false;
  }
}

/**
 * A tiny script for <head>: when any picture fails to load it is marked
 * `data-failed`, and the CSS in globals.css fades it out so the neutral
 * placeholder underneath shows instead of a broken-image icon. It listens from
 * the very start of the page, so it also catches pictures that fail before
 * React is running, and it clears the mark if the picture later loads.
 */
export const IMAGE_FALLBACK_SCRIPT = `(function(){function h(e){var t=e.target;if(t&&t.tagName==="IMG"){if(e.type==="error")t.setAttribute("data-failed","");else t.removeAttribute("data-failed")}}document.addEventListener("error",h,true);document.addEventListener("load",h,true)})()`;

/** The neutral stand-in shown when there is no picture or it fails to load. */
export function ImagePlaceholder({ className }: { className?: string }) {
  return (
    <span aria-hidden data-placeholder className={cn("absolute inset-0 flex items-center justify-center bg-muted text-muted-foreground/50", className)}>
      <svg width="36%" height="36%" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" style={{ maxWidth: 56, maxHeight: 56 }}>
        <path d="M4 11.5 12 5l8 6.5" />
        <path d="M6.5 10v9h11v-9" />
        <path d="M12 19v-5c0-1.7 1.3-3 3-3 0 1.7-1.3 3-3 3" />
      </svg>
    </span>
  );
}

/**
 * Fills its (relatively positioned) parent with a picture, drawn over a neutral
 * placeholder. Unsplash pictures are resized by the Next.js image optimiser
 * (same srcset as next/image); any other address is shown as it is. Renders
 * plain HTML, so it adds no JavaScript to the page.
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
  if (!src) return <ImagePlaceholder />;
  const classes = cn("safe-image absolute inset-0 h-full w-full object-cover", className);
  if (canOptimise(src)) {
    const { props } = getImageProps({ src, alt, fill: true, sizes, priority, quality });
    // The main picture of a page is fetched first, before the browser has even laid the page out.
    if (priority) preload(props.src, { as: "image", imageSrcSet: props.srcSet, imageSizes: props.sizes, fetchPriority: "high" });
    return (
      <>
        <ImagePlaceholder />
        {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- props (alt, srcset, sizes) come from next/image */}
        <img {...props} style={undefined} fetchPriority={priority ? "high" : undefined} className={classes} />
      </>
    );
  }
  return (
    <>
      <ImagePlaceholder />
      {/* eslint-disable-next-line @next/next/no-img-element -- hosts outside the optimiser's allow-list */}
      <img src={src} alt={alt} loading={priority ? "eager" : "lazy"} decoding="async" className={classes} />
    </>
  );
}
