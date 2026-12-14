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
    <header className="sticky top-0 z-40 border-b bg-background shadow-[0_1px_0_rgba(11,44,82,0.04)]">
      <div className="hidden bg-primary text-primary-foreground md:block">
        <div className="container-page flex h-9 items-center justify-between text-sm">
          <p className="tracking-wide text-primary-foreground/85">Private event place and staycation · Novaliches, Quezon City</p>
          <Link href="/#location" className="underline-offset-4 hover:underline">
            Find us
          </Link>
        </div>
      </div>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-card focus:p-3">
        Skip to content
      </a>
      <div className="container-page flex h-16 items-center justify-between gap-4">
        <Link href="/" className="flex min-h-11 flex-col justify-center leading-none text-primary">
          <span className="font-display text-lg font-bold uppercase tracking-[0.22em]">Villa Wellsha</span>
          <span className="mt-1 text-[0.7rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Events &amp; Staycation</span>
        </Link>
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="flex min-h-11 items-center rounded-md px-3 text-[0.95rem] font-semibold text-primary underline-offset-8 transition-colors hover:underline">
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
