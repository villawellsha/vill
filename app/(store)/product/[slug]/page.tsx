import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SafeImage } from "@/components/safe-image";
import { Price, ProductCard } from "@/components/store/product-card";
import { PurchasePanel, PurchaseProvider, StickyBuyBar } from "@/components/store/purchase";
import { Tabs } from "@/components/store/tabs";
import { site } from "@/content/site";
import { getProductBySlug, relatedProducts } from "@/lib/catalog";
import { getDb } from "@/lib/db";
import { peso } from "@/lib/format";
import { getSettings } from "@/lib/settings";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProductBySlug(await getDb(), slug);
  if (!product) return { title: "Product not found" };
  return { title: product.name, description: product.description.slice(0, 160) };
}

/** Tab copy: one paragraph per line. */
function Lines({ text, empty }: { text: string; empty: string }) {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return <p className="text-muted-foreground">{empty}</p>;
  return (
    <div className="max-w-prose space-y-3 leading-relaxed">
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}

export default async function ProductPage({ params }: Props) {
  const { slug } = await params;
  const db = await getDb();
  const product = await getProductBySlug(db, slug);
  if (!product) notFound();
  const [related, settings] = await Promise.all([relatedProducts(db, product), getSettings(db)]);
  const images: (string | null)[] = product.images.length > 0 ? product.images : [null];

  return (
    <PurchaseProvider name={product.name} price={product.price} variants={product.variants}>
      <div className="mx-auto max-w-6xl lg:px-6 lg:pt-10">
        <div className="lg:grid lg:grid-cols-[1.1fr_1fr] lg:gap-14">
          {/* Phones: swipe through the pictures. Wide screens: a stacked gallery. */}
          <div
            aria-label={`${product.name} pictures`}
            role="group"
            tabIndex={images.length > 1 ? 0 : undefined}
            className="no-scrollbar flex snap-x snap-mandatory gap-2 overflow-x-auto lg:grid lg:grid-cols-2 lg:gap-3 lg:overflow-visible"
          >
            {images.map((image, index) => (
              <div
                key={`${image}-${index}`}
                className={`relative aspect-[4/5] shrink-0 snap-center overflow-hidden bg-muted lg:w-auto lg:rounded-lg ${images.length > 1 ? "w-[88%]" : "w-full"} ${index === 0 ? "lg:col-span-2" : ""}`}
              >
                <SafeImage
                  src={image}
                  alt={index === 0 ? product.name : `${product.name}, picture ${index + 1}`}
                  sizes={index === 0 ? "(min-width: 1024px) 600px, 88vw" : "(min-width: 1024px) 300px, 88vw"}
                  priority={index === 0}
                />
              </div>
            ))}
          </div>

          <div className="px-5 pt-6 sm:px-6 lg:sticky lg:top-24 lg:self-start lg:px-0 lg:pt-2">
            <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
              <Link href="/shop" className="inline-block py-1 underline-offset-4 hover:underline">
                Shop
              </Link>
              <span aria-hidden> / </span>
              <Link href={`/shop?category=${encodeURIComponent(product.category)}`} className="inline-block py-1 underline-offset-4 hover:underline">
                {product.category}
              </Link>
            </nav>
            <h1 className="mt-2 font-display text-4xl leading-[1.05] tracking-tight sm:text-5xl">{product.name}</h1>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Price price={product.price} compareAt={product.compareAt} className="text-2xl" />
              {product.soldOut && <span className="rounded-full bg-foreground px-3 py-1 text-xs font-semibold uppercase tracking-wider text-background">Sold out</span>}
            </div>
            <p className="mt-5 max-w-prose text-[1.05rem] leading-relaxed text-foreground/85">{product.description}</p>

            <div className="mt-7">
              <PurchasePanel />
            </div>
            <p className="mt-5 text-sm text-muted-foreground">
              Free shipping on orders of {peso(settings.freeShippingThreshold)} or more. Pay with cash on delivery or GCash.
            </p>

            <div className="mt-8">
              <Tabs
                tabs={[
                  { id: "details", label: "Details", content: <Lines text={product.details} empty="No extra details for this product yet." /> },
                  { id: "use", label: "How to use", content: <Lines text={product.howToUse} empty="No instructions for this product yet." /> },
                  {
                    id: "shipping",
                    label: "Shipping",
                    content: (
                      <div className="max-w-prose space-y-3 leading-relaxed">
                        {site.shipping.map((line) => (
                          <p key={line}>{line}</p>
                        ))}
                        <p>
                          Shipping is {peso(settings.shippingFee.ncr)} within Metro Manila, {peso(settings.shippingFee.luzon)} to the rest of Luzon and{" "}
                          {peso(settings.shippingFee.vismin)} to Visayas and Mindanao. Orders of {peso(settings.freeShippingThreshold)} or more ship free.
                        </p>
                      </div>
                    ),
                  },
                ]}
              />
            </div>
          </div>
        </div>

        {related.length > 0 && (
          <section aria-labelledby="related" className="px-5 pb-10 pt-14 sm:px-6 lg:px-0 lg:pt-24">
            <p className="eyebrow text-accent">More from {product.category}</p>
            <h2 id="related" className="mt-2 font-display text-3xl tracking-tight">
              Goes well with
            </h2>
            <ul className="mt-6 grid grid-cols-2 gap-x-4 gap-y-9 sm:grid-cols-3 sm:gap-x-6">
              {related.map((item) => (
                <li key={item.id}>
                  <ProductCard product={item} sizes="(min-width: 1024px) 360px, (min-width: 640px) 33vw, 50vw" />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <StickyBuyBar />
    </PurchaseProvider>
  );
}
