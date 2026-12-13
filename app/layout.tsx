import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, Mulish } from "next/font/google";
import { site } from "@/content/site";
import { siteUrl } from "@/lib/content";
import "./globals.css";

// Style direction A, "Garden Reception": a serif for headings, a quiet sans for reading.
const heading = Cormorant_Garamond({
  variable: "--font-heading-face",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  display: "swap",
});
const body = Mulish({
  variable: "--font-body-face",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: site.seo.title,
  description: site.seo.description,
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-PH" className={`${heading.variable} ${body.variable} antialiased`}>
      <body>{children}</body>
    </html>
  );
}
