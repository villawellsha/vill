import type { Metadata, Viewport } from "next";
import { Figtree, Fraunces } from "next/font/google";
import { site } from "@/content/site";
import "./globals.css";

const display = Fraunces({ variable: "--font-display", subsets: ["latin"], display: "swap", weight: "variable", axes: ["opsz"] });
const body = Figtree({ variable: "--font-body", subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3204"),
  title: { default: site.name, template: `%s · ${site.shortName}` },
  description: `${site.name}. ${site.tagline}. Check availability, see the exact price and reserve with a GCash deposit.`,
};

export const viewport: Viewport = { themeColor: "#faf6ef", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${display.variable} ${body.variable} antialiased`}>{children}</body>
    </html>
  );
}
