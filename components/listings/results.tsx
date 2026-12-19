import { ListingGrid } from "@/components/listings/listing-card";
import { MapLoader } from "@/components/listings/map-loader";
import { mapPoints } from "@/lib/listings/present";
import type { ListingRow } from "@/lib/supabase/database.types";

/** Results as a list and on a map. With no map point on any of them, the list alone. */
export function Results({ listings }: { listings: ListingRow[] }) {
  const points = mapPoints(listings);
  return (
    <div className="space-y-4">
      {points.length > 0 ? (
        <section aria-label="Map" className="space-y-1">
          <MapLoader points={points} />
          {points.length < listings.length ? (
            <p className="text-xs text-muted">
              {points.length} of {listings.length} places are on the map. The others have no map point yet; they are all in the list below.
            </p>
          ) : null}
        </section>
      ) : null}
      <ListingGrid listings={listings} />
    </div>
  );
}

export function LoadProblem({ reason }: { reason: "not_configured" | "failed" }) {
  return (
    <div role={reason === "failed" ? "alert" : "status"} className="rounded-md border border-line bg-paper px-3 py-2 text-sm">
      {reason === "not_configured"
        ? "Listings are not set up on this site yet. Nothing can be shown."
        : "The listings could not be loaded. Reload the page to try again."}
    </div>
  );
}
