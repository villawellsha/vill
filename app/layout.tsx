import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { BRAND } from "@/lib/brand";
import "./globals.css";

const sans = Inter({ variable: "--font-sans-face", subsets: ["latin", "latin-ext"] });
// The figures typeface: monospaced, so every digit lines up on every tile.
const num = JetBrains_Mono({ variable: "--font-num-face", subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700"] });

export const metadata: Metadata = {
  title: { default: `${BRAND.short} KPIs`, template: `%s · ${BRAND.short} KPIs` },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#0a0d12", colorScheme: "dark" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-PH">
      <body className={`${sans.variable} ${num.variable} antialiased`}>{children}</body>
    </html>
  );
}
