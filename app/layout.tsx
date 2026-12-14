import type { Metadata, Viewport } from "next";
import { Figtree, Fraunces } from "next/font/google";
import "./globals.css";

// Fonts are wired through CSS variables so the design pass can swap them here only.
const body = Figtree({ variable: "--font-body", subsets: ["latin"], display: "swap" });
// The heading face sets the hero headline, so it is preloaded.
const heading = Fraunces({ variable: "--font-heading", subsets: ["latin"], display: "swap", axes: ["opsz"], preload: true });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.SITE_URL || "http://localhost:3000"),
  title: { default: "Villa Wellsha — event place and Airbnb in Novaliches, Quezon City", template: "%s · Villa Wellsha" },
  description:
    "Villa Wellsha is a private event place and Airbnb-style stay in Novaliches, Quezon City. One booking at a time. Check your date online.",
  applicationName: "Villa Wellsha",
  openGraph: { type: "website", siteName: "Villa Wellsha", locale: "en_PH" },
  twitter: { card: "summary_large_image" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#1f3b2d" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${heading.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
