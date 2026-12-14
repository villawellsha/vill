import type { Metadata } from "next";
import Link from "next/link";
import { SearchIcon } from "@/components/icons";
import { StoreEmpty } from "@/components/store/empty";
import { ProductCard } from "@/components/store/product-card";
import { buttonVariants } from "@/components/ui/button";
import { isSort, listCategories, listProducts, SORTS, type Sort } from "@/lib/catalog";
import { getDb } from "@/lib/db";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Shop" };

type Params = { category?: string | string[]; sort?: string | string[]; q?: string | string[] };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

/** Builds a /shop address that keeps the filter, sort and search in the URL. */
function shopUrl(state: { category: string; sort: Sort; q: string }, change: Partial<{ category: string; sort: Sort; q: string }>) {
  const next = { ...state, ...change };
  const params = new URLSearchParams();
  if (next.category) params.set("category", next.category);
  if (next.sort !== "featured") params.set("sort", next.sort);
  if (next.q) params.set("q", next.q);
  const query = params.toString();
  return query ? `/shop?${query}` : "/shop";
}

const chip = (active: boolean) =>
  cn(
    "inline-flex h-11 shrink-0 items-center rounded-full border px-4 text-sm font-medium transition-colors",
    active ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-card hover:border-foreground/40",
  );

export default async function ShopPage({ searchParams }: { searchParams: Promise<Params> }) {
  const raw = await searchParams;
  const db = await getDb();
  const categories = await listCategories(db);
  const category = categories.some((c) => c.name === one(raw.category)) ? one(raw.category) : "";
  const sortParam = one(raw.sort);
  const sort: Sort = isSort(sortParam) ? sortParam : "featured";
  const q = one(raw.q).trim().slice(0, 80);
  const state = { category, sort, q };
  const products = await listProducts(db, state);
  const storeIsEmpty = categories.length === 0;

  return (
    <div className="mx-auto max-w-6xl px-5 pb-8 pt-10 sm:px-6 lg:pt-14">
      <p className="eyebrow text-accent">{category || "All products"}</p>
      <h1 className="mt-2 font-display text-4xl tracking-tight sm:text-5xl">{q ? `Results for “${q}”` : "Shop"}</h1>

      {!storeIsEmpty && (
        <div className="mt-8 space-y-4">
          <form action="/shop" role="search" className="relative max-w-md">
            {category && <input type="hidden" name="category" value={category} />}
            {sort !== "featured" && <input type="hidden" name="sort" value={sort} />}
            <label htmlFor="shop-search" className="sr-only">
              Search products by name
            </label>
            <SearchIcon width={18} height={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              id="shop-search"
              name="q"
              type="search"
              enterKeyHint="search"
              defaultValue={q}
              placeholder="Search by name"
              className="h-12 w-full rounded-full border border-input bg-card pl-11 pr-24 text-base placeholder:text-muted-foreground"
            />
            <button type="submit" className="absolute right-1.5 top-1.5 h-9 rounded-full bg-secondary px-4 text-sm font-semibold text-secondary-foreground">
              Search
            </button>
          </form>

          <nav aria-label="Category" className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 sm:mx-0 sm:flex-wrap sm:px-0">
            <Link href={shopUrl(state, { category: "" })} className={chip(category === "")} aria-current={category === "" ? "true" : undefined}>
              All
            </Link>
            {categories.map((c) => (
              <Link key={c.name} href={shopUrl(state, { category: c.name })} className={chip(category === c.name)} aria-current={category === c.name ? "true" : undefined}>
                {c.name}
              </Link>
            ))}
          </nav>

          <nav aria-label="Sort" className="no-scrollbar -mx-5 flex items-center gap-1 overflow-x-auto px-5 text-sm sm:mx-0 sm:px-0">
            <span className="mr-1 shrink-0 text-muted-foreground">Sort</span>
            {(Object.keys(SORTS) as Sort[]).map((key) => (
              <Link
                key={key}
                href={shopUrl(state, { sort: key })}
                aria-current={sort === key ? "true" : undefined}
                className={cn(
                  "inline-flex h-11 shrink-0 items-center rounded-full px-3 underline-offset-4 transition-colors",
                  sort === key ? "font-semibold underline decoration-accent decoration-2" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {SORTS[key]}
              </Link>
            ))}
          </nav>
        </div>
      )}

      {products.length > 0 ? (
        <>
          <p className="mt-8 text-sm text-muted-foreground" role="status">
            {products.length} {products.length === 1 ? "product" : "products"}
          </p>
          <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-9 sm:gap-x-6 lg:grid-cols-4">
            {products.map((product) => (
              <li key={product.id}>
                <ProductCard product={product} sizes="(min-width: 1024px) 270px, 50vw" />
              </li>
            ))}
          </ul>
        </>
      ) : storeIsEmpty ? (
        <StoreEmpty
          title="The shop is not stocked yet"
          action={
            <Link href="/" className={buttonVariants({ variant: "outline", size: "lg" })}>
              Back to the homepage
            </Link>
          }
        >
          <p>Our first small batches are still being made. Please check back soon.</p>
        </StoreEmpty>
      ) : (
        <StoreEmpty
          title="Nothing matches that"
          action={
            <Link href="/shop" className={buttonVariants({ size: "lg" })}>
              See all products
            </Link>
          }
        >
          <p>{q ? `We could not find “${q}”${category ? ` in ${category}` : ""}. Try a shorter word, or browse everything.` : "There is nothing in this category right now."}</p>
        </StoreEmpty>
      )}
    </div>
  );
}
