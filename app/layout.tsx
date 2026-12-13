import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import { site } from "@/content/site";
import { siteUrl } from "@/lib/content";
import "./globals.css";

// Both roles use one family for now; the design pass gives each its own.
const body = Geist({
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
    <html lang="en-PH" className={`${body.variable} antialiased`} style={{ ["--font-heading-face" as string]: "var(--font-body-face)" }}>
      <body>{children}</body>
    </html>
  );
}
