import Link from "next/link";
import { CartButton } from "@/components/cart/cart-button";
import { BrandMark, SearchIcon } from "@/components/icons";
import { brand } from "@/lib/brand";
import { peso } from "@/lib/format";
import { HeaderSearch } from "./header-search";

export function Header({ freeShippingThreshold }: { freeShippingThreshold: number }) {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-card focus:px-4 focus:py-2">
        Skip to content
      </a>
      <p className="bg-secondary px-4 py-2 text-center text-xs tracking-wide text-secondary-foreground">
        Free shipping nationwide on orders of {peso(freeShippingThreshold)} or more · Cash on delivery or GCash
      </p>
      <header className="sticky top-0 z-30 border-b border-border/70 bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-1 px-4 sm:gap-3 sm:px-6">
          <Link href="/" className="mr-auto flex items-center gap-2 py-2" aria-label={`${brand.name} home`}>
            <BrandMark width={26} height={26} className="text-accent" />
            <span className="font-display text-[1.35rem] leading-none tracking-tight">{brand.name}</span>
          </Link>
          <nav aria-label="Main" className="flex items-center">
            <Link href="/shop" className="inline-flex h-11 items-center rounded-full px-4 text-sm font-medium transition-colors hover:bg-muted">
              Shop
            </Link>
          </nav>
          <form action="/shop" role="search" className="relative hidden md:block">
            <label htmlFor="header-search" className="sr-only">
              Search products
            </label>
            <SearchIcon width={18} height={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              id="header-search"
              name="q"
              type="search"
              placeholder="Search"
              className="h-10 w-44 rounded-full border border-border bg-card pl-10 pr-4 text-sm transition-[width] placeholder:text-muted-foreground focus:w-60"
            />
          </form>
          <HeaderSearch />
          <CartButton />
        </div>
      </header>
    </>
  );
}
