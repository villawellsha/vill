import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { LoadProblem, Results } from "@/components/listings/results";
import { EmptyState, Loading, PageHeading } from "@/components/ui";
import { listAreas, searchListings } from "@/lib/listings/queries";
import { parseSearch } from "@/lib/listings/search";

export const metadata: Metadata = { title: "Places by area" };

async function Area({ params }: Pick<PageProps<"/areas/[slug]">, "params">) {
  const { slug } = await params;
  const { filters } = parseSearch({ area: slug });
  const [areas, listings] = await Promise.all([listAreas(), filters.area ? searchListings(filters) : Promise.resolve({ ok: true as const, data: [] })]);
  const others = (areas.ok ? areas.data : []).filter((area) => area.area_slug !== filters.area);
  const name = listings.ok && listings.data.length > 0 ? listings.data[0].area : null;

  return (
    <div className="space-y-6">
      <PageHeading title={name ? `Places to rent in ${name}` : "Places by area"} />
      {!listings.ok ? (
        <LoadProblem reason={listings.reason} />
      ) : listings.data.length === 0 ? (
        <EmptyState title="Nothing is listed in this area right now">Places appear as soon as they are free. Try another area, or search everything.</EmptyState>
      ) : (
        <Results listings={listings.data} />
      )}
      <nav aria-label="Other areas" className="flex flex-wrap gap-x-5 gap-y-1">
        {others.map((area) => (
          <Link key={area.area_slug} href={`/areas/${area.area_slug}`} className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
            {area.area} ({area.listing_count})
          </Link>
        ))}
        <Link href="/search" className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
          Search all places
        </Link>
      </nav>
    </div>
  );
}

export default function AreaPage({ params }: PageProps<"/areas/[slug]">) {
  return (
    <Suspense fallback={<Loading label="Loading places…" />}>
      <Area params={params} />
    </Suspense>
  );
}
