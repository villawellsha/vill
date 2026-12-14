import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { brand } from "@/lib/brand";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-5 text-center">
      <p className="eyebrow text-accent">{brand.name}</p>
      <h1 className="mt-3 font-display text-4xl tracking-tight">We could not find that page</h1>
      <p className="mt-3 text-muted-foreground">It may have moved, or the product may no longer be sold.</p>
      <Link href="/shop" className={buttonVariants({ size: "lg", className: "mt-7" })}>
        Go to the shop
      </Link>
    </main>
  );
}
