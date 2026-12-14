import Link from "next/link";
import { Button } from "@/components/ui/button";

const NAV = [
  { href: "/packages", label: "Packages" },
  { href: "/gallery", label: "Gallery" },
  { href: "/#faq", label: "FAQ" },
  { href: "/contact", label: "Contact" },
];

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-card focus:p-3">
        Skip to content
      </a>
      <div className="container-page flex h-16 items-center justify-between gap-4">
        <Link href="/" className="flex min-h-11 items-center font-display text-xl font-semibold tracking-tight">
          Villa Wellsha
        </Link>
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="flex min-h-11 items-center rounded-md px-3 text-[0.95rem] font-medium text-muted-foreground transition-colors hover:text-foreground">
              {n.label}
            </Link>
          ))}
          <Button asChild variant="accent" className="ml-2">
            <Link href="/book">Check your date</Link>
          </Button>
        </nav>
        <details className="group relative md:hidden">
          <summary className="flex min-h-11 cursor-pointer list-none items-center rounded-md border px-4 font-medium [&::-webkit-details-marker]:hidden">
            Menu
          </summary>
          <nav aria-label="Main" className="absolute right-0 top-full mt-2 w-56 rounded-lg border bg-card p-2 shadow-lg">
            {[...NAV, { href: "/book", label: "Check your date" }].map((n) => (
              <Link key={n.href} href={n.href} className="flex min-h-11 items-center rounded-md px-3 font-medium hover:bg-muted">
                {n.label}
              </Link>
            ))}
          </nav>
        </details>
      </div>
    </header>
  );
}
