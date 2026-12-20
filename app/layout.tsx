import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Triple R Rentals", template: "%s · Triple R Rentals" },
  description: "Houses, commercial spaces and beds for rent.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:rounded focus:bg-paper focus:px-3 focus:py-2"
        >
          Skip to content
        </a>
        <SiteHeader />
        <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">
          {children}
        </main>
        <footer className="border-t border-line bg-paper">
          <div className="mx-auto w-full max-w-5xl px-4 py-4 text-sm text-muted">
            Triple R Rentals. No tracking or advertising scripts on this site.{" "}
            <Link href="/privacy" className="underline underline-offset-2">
              Privacy notice
            </Link>
          </div>
        </footer>
      </body>
    </html>
  );
}
