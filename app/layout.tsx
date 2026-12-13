import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({ variable: "--font-sans-face", subsets: ["latin", "latin-ext"] });

export const metadata: Metadata = {
  title: { default: "HR system", template: "%s · HR system" },
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-PH">
      <body className={`${inter.variable} antialiased`}>{children}</body>
    </html>
  );
}
