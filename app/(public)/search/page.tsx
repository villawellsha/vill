import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { LoadProblem, Results } from "@/components/listings/results";
import { SearchForm } from "@/components/listings/search-form";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { listAreas, searchListings } from "@/lib/listings/queries";
import { hasFilters, parseSearch } from "@/lib/listings/search";

export const metadata: Metadata = { title: "Find a place" };

async function Search({ searchParams }: Pick<PageProps<"/search">, "searchParams">) {
  const { filters, values, problems } = parseSearch(await searchParams);
  const [areas, listings] = await Promise.all([listAreas(), searchListings(filters)]);

  return (
    <div className="space-y-6">
      <SearchForm areas={areas.ok ? areas.data : []} values={values} />
      {problems.map((problem) => (
        <Notice key={problem} tone="warn">
          {problem}
        </Notice>
      ))}
      {!listings.ok ? (
        <LoadProblem reason={listings.reason} />
      ) : listings.data.length === 0 ? (
        <EmptyState title={hasFilters(filters) ? "No place matches that search" : "Nothing is listed right now"}>
          {hasFilters(filters) ? (
            <>
              Try a wider price range, another area, or a later move-in date.{" "}
              <Link href="/search" className="text-brand underline underline-offset-2">
                Clear the search
              </Link>
            </>
          ) : (
            "Places appear here as soon as they are free. Check back soon."
          )}
        </EmptyState>
      ) : (
        <section aria-labelledby="results-heading" className="space-y-3">
          <h2 id="results-heading" className="text-lg font-medium" role="status">
            {listings.data.length} {listings.data.length === 1 ? "place" : "places"}
            {hasFilters(filters) ? (listings.data.length === 1 ? " matches your search" : " match your search") : " listed"}, lowest rent first
          </h2>
          <Results listings={listings.data} />
        </section>
      )}
    </div>
  );
}

export default function SearchPage({ searchParams }: PageProps<"/search">) {
  return (
    <>
      <PageHeading title="Find a place" lead="Search by area, type, monthly rent and the date you want to move in." />
      <Suspense fallback={<Loading label="Searching…" />}>
        <Search searchParams={searchParams} />
      </Suspense>
    </>
  );
}
