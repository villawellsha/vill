import Link from "next/link";
import { Suspense } from "react";
import { ListingGrid } from "@/components/listings/listing-card";
import { LoadProblem } from "@/components/listings/results";
import { SearchForm } from "@/components/listings/search-form";
import { EmptyState, Loading, PageHeading } from "@/components/ui";
import { listAreas, searchListings } from "@/lib/listings/queries";

const HOME_LISTINGS = 12;
const NO_FILTERS = { area: null, category: null, minCentavos: null, maxCentavos: null, moveIn: null };

async function Home() {
  const [areas, listings] = await Promise.all([listAreas(), searchListings(NO_FILTERS, HOME_LISTINGS + 1)]);
  if (!listings.ok) return <LoadProblem reason={listings.reason} />;
  const areaRows = areas.ok ? areas.data : [];
  const shown = listings.data.slice(0, HOME_LISTINGS);

  return (
    <div className="space-y-8">
      <SearchForm areas={areaRows} />

      {areaRows.length > 0 ? (
        <section aria-labelledby="areas-heading">
          <h2 id="areas-heading" className="text-lg font-medium">
            Browse by area
          </h2>
          <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
            {areaRows.map((area) => (
              <li key={area.area_slug}>
                <Link href={`/areas/${area.area_slug}`} className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
                  {area.area} ({area.listing_count})
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="listings-heading" className="space-y-3">
        <h2 id="listings-heading" className="text-lg font-medium">
          Places you can rent
        </h2>
        {shown.length === 0 ? (
          <EmptyState title="Nothing is listed right now">Places appear here as soon as they are free. Check back soon.</EmptyState>
        ) : (
          <>
            <ListingGrid listings={shown} />
            <p>
              <Link href="/search" className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
                {listings.data.length > HOME_LISTINGS ? "See all places, with a map" : "See these on a map"}
              </Link>
            </p>
          </>
        )}
      </section>
    </div>
  );
}

export default function HomePage() {
  return (
    <>
      <PageHeading title="Places to rent" lead="Houses and apartments, commercial spaces, and beds in shared rooms." />
      <Suspense fallback={<Loading label="Loading places…" />}>
        <Home />
      </Suspense>
    </>
  );
}
