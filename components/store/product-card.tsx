import Link from "next/link";
import { SafeImage } from "@/components/safe-image";
import { peso } from "@/lib/format";
import type { ProductCard as Card } from "@/lib/types";
import { cn } from "@/lib/utils";

export function Price({ price, compareAt, className }: { price: number; compareAt: number | null; className?: string }) {
  return (
    <p className={cn("tabular flex flex-wrap items-baseline gap-x-2", className)}>
      <span className={compareAt ? "font-semibold text-accent" : "font-semibold"}>
        {compareAt && <span className="sr-only">Now </span>}
        {peso(price)}
      </span>
      {compareAt && (
        <s className="text-[0.85em] text-muted-foreground">
          <span className="sr-only">Was </span>
          {peso(compareAt)}
        </s>
      )}
    </p>
  );
}

export function ProductCard({ product, sizes, className }: { product: Card; sizes: string; className?: string }) {
  return (
    <Link
      href={`/product/${product.slug}`}
      prefetch={false}
      className={cn("group block rounded-lg transition-transform duration-200 active:scale-[0.98]", className)}
    >
      <div className="relative aspect-[4/5] overflow-hidden rounded-lg bg-muted">
        <SafeImage
          src={product.image}
          alt={product.name}
          sizes={sizes}
          className={cn("transition-transform duration-700 ease-out group-hover:scale-[1.04]", product.soldOut && "opacity-60 grayscale-[35%]")}
        />
        {product.soldOut ? (
          <span className="absolute left-3 top-3 rounded-full bg-foreground px-3 py-1 text-xs font-semibold uppercase tracking-wider text-background">Sold out</span>
        ) : (
          product.compareAt && (
            <span className="absolute left-3 top-3 rounded-full bg-accent px-3 py-1 text-xs font-semibold uppercase tracking-wider text-accent-foreground">Sale</span>
          )
        )}
      </div>
      <div className="px-0.5 pt-3">
        <p className="text-xs uppercase tracking-[0.14em] text-muted-foreground">{product.category}</p>
        <h3 className="mt-1 font-display text-lg leading-snug group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4">{product.name}</h3>
        <Price price={product.price} compareAt={product.compareAt} className="mt-1 text-[0.95rem]" />
      </div>
    </Link>
  );
}
