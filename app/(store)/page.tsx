import Link from "next/link";
import { ArrowIcon, CheckIcon } from "@/components/icons";
import { SafeImage } from "@/components/safe-image";
import { StoreEmpty } from "@/components/store/empty";
import { ProductCard } from "@/components/store/product-card";
import { buttonVariants } from "@/components/ui/button";
import { site } from "@/content/site";
import { brand } from "@/lib/brand";
import { featuredProducts, getHeroProduct, listCategories } from "@/lib/catalog";
import { getDb } from "@/lib/db";
import { peso } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { cn } from "@/lib/utils";

export default async function HomePage() {
  const db = await getDb();
  const settings = await getSettings(db);
  const [hero, featured, categories] = await Promise.all([getHeroProduct(db, settings.heroProductId), featuredProducts(db), listCategories(db)]);
  const instagram = brand.social.find((s) => s.label === "Instagram");
  // Shown only when the owner has supplied a real story and real photographs (content/site.ts).
  const story = site.story;

  return (
    <>
      {hero ? (
        <section className="relative isolate flex min-h-[min(88svh,46rem)] items-end overflow-hidden bg-secondary text-white lg:min-h-[min(84svh,50rem)]">
          <div className="absolute inset-0 -z-10">
            <SafeImage src={hero.images[0]} alt="" sizes="100vw" priority quality={70} />
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/10" />
          </div>
          <div className="mx-auto w-full max-w-6xl px-5 pb-10 pt-40 sm:px-6 lg:pb-16">
            <p className="eyebrow text-white/85">{site.hero.eyebrow}</p>
            <h1 className="mt-3 max-w-[12ch] font-display text-[clamp(2.9rem,13vw,6rem)] font-normal leading-[0.95] tracking-tight">{site.hero.promise}</h1>
            <p className="mt-5 max-w-md text-base text-white/90 sm:text-lg">{site.hero.body}</p>
            <div className="mt-7 flex flex-col gap-4 sm:flex-row sm:items-center">
              <Link href={`/product/${hero.slug}`} className={cn(buttonVariants({ size: "lg" }), "h-14 w-full justify-between sm:w-auto sm:justify-center")}>
                <span>
                  Shop {hero.name} · {peso(hero.price)}
                </span>
                <ArrowIcon width={20} height={20} />
              </Link>
            </div>
          </div>
        </section>
      ) : (
        <section className="bg-secondary text-secondary-foreground">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:px-6 lg:py-28">
            <p className="eyebrow text-secondary-foreground/75">{site.hero.eyebrow}</p>
            <h1 className="mt-3 max-w-[14ch] font-display text-[clamp(2.75rem,12vw,5.5rem)] leading-[0.95] tracking-tight">{site.hero.promise}</h1>
            <p className="mt-5 max-w-md text-lg text-secondary-foreground/85">Nothing is on sale yet. Please check back soon.</p>
            <a href="#faqs" className={cn(buttonVariants({ size: "lg" }), "mt-7 h-14")}>
              How ordering works
            </a>
          </div>
        </section>
      )}

      <div className="border-b border-border bg-card">
        <ul className="mx-auto grid max-w-6xl grid-cols-3 divide-x divide-border px-2 text-center text-[0.7rem] font-semibold uppercase leading-snug tracking-[0.12em] sm:text-xs">
          {["Delivery across the Philippines", "Cash on delivery or GCash", `Free shipping from ${peso(settings.freeShippingThreshold)}`].map((point) => (
            <li key={point} className="flex items-center justify-center px-2 py-4">
              {point}
            </li>
          ))}
        </ul>
      </div>

      <section aria-labelledby="best-sellers" className="mx-auto max-w-6xl px-5 pt-16 sm:px-6 lg:pt-24">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="eyebrow text-accent">Best sellers</p>
            <h2 id="best-sellers" className="mt-2 font-display text-3xl tracking-tight sm:text-4xl">
              The ones that keep selling out
            </h2>
          </div>
          {featured.length > 0 && (
            <Link href="/shop" className="hidden shrink-0 items-center gap-2 py-2 text-sm font-semibold underline-offset-4 hover:underline sm:inline-flex">
              Shop everything <ArrowIcon width={18} height={18} />
            </Link>
          )}
        </div>
        {featured.length > 0 ? (
          <ul className="no-scrollbar -mx-5 mt-8 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-6 sm:overflow-visible sm:px-0 lg:grid-cols-4">
            {featured.map((product) => (
              <li key={product.id} className="w-[68%] shrink-0 snap-start sm:w-auto">
                <ProductCard product={product} sizes="(min-width: 1024px) 270px, (min-width: 640px) 45vw, 68vw" />
              </li>
            ))}
          </ul>
        ) : (
          <StoreEmpty
            title="Nothing on the shelves yet"
            action={
              brand.contact.email ? (
                <a href={`mailto:${brand.contact.email}`} className={buttonVariants({ variant: "outline", size: "lg" })}>
                  Ask when we open
                </a>
              ) : undefined
            }
          >
            <p>Nothing is on sale yet. Please check back soon.</p>
          </StoreEmpty>
        )}
        {featured.length > 0 && (
          <Link href="/shop" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "mt-8 w-full sm:hidden")}>
            Shop everything
          </Link>
        )}
      </section>

      {categories.length > 0 && (
        <section aria-labelledby="categories" className="below-fold mx-auto max-w-6xl px-5 pt-16 sm:px-6 lg:pt-24">
          <p className="eyebrow text-accent">Shop by shelf</p>
          <h2 id="categories" className="mt-2 font-display text-3xl tracking-tight sm:text-4xl">
            Browse the shelves
          </h2>
          <ul className="mt-8 grid gap-4 sm:grid-cols-3 sm:gap-6">
            {categories.map((category) => (
              <li key={category.name}>
                <Link
                  href={`/shop?category=${encodeURIComponent(category.name)}`}
                  className="group relative block aspect-[16/10] overflow-hidden rounded-lg bg-secondary transition-transform duration-200 active:scale-[0.98] sm:aspect-[4/5]"
                >
                  <SafeImage src={category.image} alt="" sizes="(min-width: 640px) 33vw, 100vw" className="transition-transform duration-700 ease-out group-hover:scale-[1.04]" />
                  <span className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
                  <span className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-5 text-white">
                    <span>
                      <span className="block font-display text-2xl leading-tight">{category.name}</span>
                      <span className="text-sm text-white/85">
                        {category.count} {category.count === 1 ? "product" : "products"}
                      </span>
                    </span>
                    <ArrowIcon className="mb-1 transition-transform group-hover:translate-x-1" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {story && (
      <section id="story" aria-labelledby="story-heading" className="below-fold mt-16 scroll-mt-20 bg-muted lg:mt-24">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-16 sm:px-6 lg:grid-cols-2 lg:gap-16 lg:py-24">
          <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-card lg:aspect-[4/5]">
            <SafeImage src={story.image} alt={story.imageAlt} sizes="(min-width: 1024px) 540px, 100vw" />
          </div>
          <div>
            <p className="eyebrow text-accent">Our story</p>
            <h2 id="story-heading" className="mt-2 font-display text-3xl leading-tight tracking-tight sm:text-5xl">
              {story.title}
            </h2>
            {story.paragraphs.map((paragraph) => (
              <p key={paragraph} className="mt-5 max-w-prose text-[1.05rem] leading-relaxed text-foreground/85">
                {paragraph}
              </p>
            ))}
            <ul className="mt-7 space-y-3">
              {story.points.map((point) => (
                <li key={point} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
                    <CheckIcon width={14} height={14} strokeWidth={2.4} />
                  </span>
                  {point}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
      )}

      {site.gallery.length > 0 && (
      <section aria-labelledby="gallery" className="below-fold mx-auto max-w-6xl px-5 pt-16 sm:px-6 lg:pt-24">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow text-accent">Gallery</p>
            <h2 id="gallery" className="mt-2 font-display text-3xl tracking-tight sm:text-4xl">
              {instagram ? instagram.handle : "Gallery"}
            </h2>
          </div>
          {instagram && (
            <a href={instagram.href} target="_blank" rel="noopener noreferrer" className="py-2 text-sm font-semibold underline underline-offset-4 hover:no-underline">
              Follow us on Instagram
            </a>
          )}
        </div>
        <ul className="mt-8 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-6">
          {site.gallery.map((shot) => (
            <li key={shot.image} className="group relative aspect-square overflow-hidden rounded-md bg-muted">
              <SafeImage src={shot.image} alt={shot.alt} sizes="(min-width: 1024px) 180px, (min-width: 640px) 33vw, 50vw" className="transition-transform duration-700 ease-out group-hover:scale-[1.05]" />
            </li>
          ))}
        </ul>
      </section>
      )}
    </>
  );
}
