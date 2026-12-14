import { getImageProps } from "next/image";
import { preload } from "react-dom";

/**
 * next/image's optimised sources (AVIF/WebP, srcset, sizes) rendered as a
 * plain <img>, so the browser has no image script to run. Fills its parent,
 * which must be `relative` with a fixed aspect ratio. Everything is lazy
 * except a `priority` image, which is preloaded.
 */
export function Photo({ src, alt, sizes, priority = false, quality, className = "" }: {
  src: string; alt: string; sizes: string; priority?: boolean; quality?: number; className?: string;
}) {
  const { props } = getImageProps({ src, alt, sizes, fill: true, quality, priority });
  if (priority && props.srcSet) {
    preload(props.src, { as: "image", imageSrcSet: props.srcSet, imageSizes: props.sizes, fetchPriority: "high" });
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- the props come from next/image's getImageProps
    <img {...props} alt={alt} className={`absolute inset-0 h-full w-full object-cover ${className}`} style={undefined} />
  );
}
