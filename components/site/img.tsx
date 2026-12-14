import Image, { type ImageProps } from "next/image";

/** next/image everywhere; SVG placeholders are served as-is (no optimiser). */
export function Img({ src, alt, ...props }: Omit<ImageProps, "src" | "alt"> & { src: string; alt: string }) {
  const unoptimized = src.endsWith(".svg");
  return <Image src={src} alt={alt} unoptimized={unoptimized} {...props} />;
}
