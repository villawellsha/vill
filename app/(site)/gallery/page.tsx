import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Img } from "@/components/site/img";
import { PageHeader, PlaceholderTag } from "@/components/site/section";
import { getContent } from "@/lib/site";

const TITLE = "Gallery";
const DESCRIPTION =
  "Photos of Villa Wellsha, a private event place and Airbnb-style stay in Novaliches, Quezon City.";
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/gallery" },
  openGraph: { title: `${TITLE} · Villa Wellsha`, description: DESCRIPTION, url: "/gallery" },
  twitter: { card: "summary_large_image", title: `${TITLE} · Villa Wellsha`, description: DESCRIPTION },
};

export default async function GalleryPage() {
  const images = (await getContent("gallery")).filter((g) => g.src);
  const allPlaceholder = images.length > 0 && images.every((g) => g.is_placeholder);
  return (
    <>
      <PageHeader eyebrow="Gallery" title="See the place" lead="Every space here is yours when you book." />
      <div className="container-page py-10 md:py-14">
        {allPlaceholder ? (
          <p className="mb-6 rounded-md border border-dashed border-[var(--status-pending)] bg-[var(--status-pending-bg)] p-3 text-[var(--status-pending)]">
            Real photos are on the way. For now, ask us on Facebook and we will send current photos of the villa.
          </p>
        ) : null}
        {images.length ? (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {images.map((g, i) => (
              <li key={g.src + i} className="relative aspect-[4/3] overflow-hidden rounded-lg bg-muted">
                <Img src={g.src} alt={g.alt || `Villa Wellsha photo ${i + 1}`} fill priority={i < 3} sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw" className="object-cover" />
                {g.is_placeholder ? (
                  <span className="absolute left-2 top-2">
                    <PlaceholderTag />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-lg border border-dashed bg-card p-10 text-center">
            <h2 className="text-2xl font-medium">Photos are coming soon</h2>
            <p className="mx-auto mt-2 max-w-md text-muted-foreground">Message us and we will send photos, or book a free visit to see the villa yourself.</p>
            <Button asChild variant="accent" className="mt-6">
              <Link href="/consultation">Book a free visit</Link>
            </Button>
          </div>
        )}
        <div className="mt-12 flex flex-col items-start gap-3 sm:flex-row">
          <Button asChild variant="accent" size="lg">
            <Link href="/book">Check your date</Link>
          </Button>
          <Button asChild variant="outline" size="lg">
            <Link href="/consultation">Visit before you book</Link>
          </Button>
        </div>
      </div>
    </>
  );
}
