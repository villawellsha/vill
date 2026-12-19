import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FavoriteButton } from "@/components/listings/favorite-button";
import { ListingCard } from "@/components/listings/listing-card";
import { LoadProblem } from "@/components/listings/results";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { getListingsByIds } from "@/lib/listings/queries";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Saved places", robots: { index: false } };

async function Favorites() {
  await requireAccess("/favorites");
  const supabase = await createClient();
  // Row Level Security returns only this person's rows.
  const { data: favorites, error } = await supabase.from("favorites").select("id, unit_id, bed_id, created_at").order("created_at", { ascending: false });
  if (error || !favorites) return <Notice tone="error">Your saved places could not be loaded. Reload the page to try again.</Notice>;
  if (favorites.length === 0) {
    return (
      <EmptyState title="You have not saved any place yet">
        Open a listing and choose “Save this place”.{" "}
        <Link href="/search" className="text-brand underline underline-offset-2">
          Find a place
        </Link>
      </EmptyState>
    );
  }

  const ids = favorites.map((favorite) => favorite.bed_id ?? favorite.unit_id).filter((value): value is string => value !== null);
  const listings = await getListingsByIds(ids);
  if (!listings.ok) return <LoadProblem reason={listings.reason} />;
  const byId = new Map(listings.data.map((listing) => [listing.listing_id, listing]));
  const gone = ids.filter((id) => !byId.has(id));

  return (
    <div className="space-y-6">
      {ids.some((id) => byId.has(id)) ? (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ids.map((id) => {
            const listing = byId.get(id);
            if (!listing) return null;
            return (
              <li key={id}>
                <ListingCard listing={listing}>
                  <FavoriteButton listingId={id} saved removeLabel="Remove" />
                </ListingCard>
              </li>
            );
          })}
        </ul>
      ) : null}
      {gone.length > 0 ? (
        <section aria-labelledby="gone-heading" className="space-y-2">
          <h2 id="gone-heading" className="text-lg font-medium">
            No longer listed
          </h2>
          <p className="text-sm text-muted">
            {gone.length === 1 ? "One place you saved is" : `${gone.length} places you saved are`} not on the site right now. It may be rented or reserved. It
            comes back here if it is listed again.
          </p>
          <ul className="space-y-2">
            {gone.map((id, index) => (
              <li key={id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-paper p-3">
                <span className="text-sm">Saved place {index + 1}</span>
                <FavoriteButton listingId={id} saved removeLabel="Remove" />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export default function FavoritesPage() {
  return (
    <>
      <PageHeading title="Saved places" lead="The listings you saved. Only you can see this list." />
      <Suspense fallback={<Loading label="Loading your saved places…" />}>
        <Favorites />
      </Suspense>
    </>
  );
}
