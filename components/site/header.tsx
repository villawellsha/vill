import Link from "next/link";
import { ButtonLink } from "@/components/ui/button";
import { site } from "@/content/site";

const LINKS = [
  { href: "/packages", label: "Stay & Celebrate" },
  { href: "/availability", label: "Availability" },
  { href: "/promos", label: "Offers" },
  { href: "/rules", label: "House Rules" },
  { href: "/contact", label: "Contact" },
];

export function Logo({ className = "" }: { className?: string }) {
  return (
    <Link href="/" className={`inline-flex flex-col leading-none ${className}`} aria-label={`${site.name}, home`}>
      <span className="display text-[1.45rem]">Villa Wellsha</span>
      <span className="mt-1 text-[0.6rem] font-semibold uppercase tracking-[0.24em] opacity-70">Events &amp; Staycation</span>
    </Link>
  );
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/90 backdrop-blur">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-full focus:bg-card focus:px-4 focus:py-2">
        Skip to content
      </a>
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 md:h-[4.5rem] md:px-6">
        <Logo />
        <nav aria-label="Main" className="hidden items-center gap-7 text-sm font-medium lg:flex">
          {LINKS.map((link) => (
            <Link key={link.href} href={link.href} className="py-2 text-foreground/80 underline-offset-8 hover:text-foreground hover:underline">
              {link.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <ButtonLink href="/book" size="sm" className="h-10 px-4">Book now</ButtonLink>
          {/* Phone menu: a plain <details>, so it works without any script. */}
          <details className="group relative lg:hidden">
            <summary className="flex h-10 cursor-pointer list-none items-center rounded-full border border-input px-4 text-sm font-semibold [&::-webkit-details-marker]:hidden">
              Menu
            </summary>
            <nav aria-label="Main, phone" className="absolute right-0 top-12 w-60 rounded-xl border border-border bg-card p-2 shadow-xl">
              {LINKS.map((link) => (
                <Link key={link.href} href={link.href} className="block rounded-lg px-4 py-3 text-base font-medium hover:bg-muted">
                  {link.label}
                </Link>
              ))}
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}
