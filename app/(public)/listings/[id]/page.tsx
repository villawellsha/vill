import type { Metadata } from "next";
import Link from "next/link";
import { cache, Suspense } from "react";
import { CostBreakdown } from "@/components/listings/cost-breakdown";
import { FavoriteButton } from "@/components/listings/favorite-button";
import { MapLoader } from "@/components/listings/map-loader";
import { LoadProblem } from "@/components/listings/results";
import { Card, Loading, PageHeading, buttonClass } from "@/components/ui";
import { getViewer } from "@/lib/auth/session";
import { publicEnv, supabaseConfigured } from "@/lib/env";
import { UNIT_TYPE_LABELS } from "@/lib/inventory/constants";
import { publicPhotoUrl } from "@/lib/inventory/media";
import { availabilityText, lines, mapPoints, rentText } from "@/lib/listings/present";
import { expireStale, getActivePolicy, getListing, getListingPhotos, getMoveInCost } from "@/lib/listings/queries";
import { onlinePayment } from "@/lib/payments/availability";
import { createClient } from "@/lib/supabase/server";
import type { ListingRow } from "@/lib/supabase/database.types";

/**
 * The listing of this request, read once for the page and for its title.
 * A checkout someone left unpaid is closed first, so its place is back on show (SPEC §12.1).
 */
const loadListing = cache(async (id: string) => {
  await expireStale();
  return getListing(id);
});

/**
 * The title is the place's own. A place that is not listed today keeps its
 * address (it may be listed again), so its page is answered, and search
 * engines are asked not to keep it.
 */
export async function generateMetadata({ params }: Pick<PageProps<"/listings/[id]">, "params">): Promise<Metadata> {
  const { id } = await params;
  const loaded = await loadListing(id);
  if (!loaded.ok) return { title: "Listing" };
  if (!loaded.data) return { title: "Not listed right now", robots: { index: false, follow: true } };
  return { title: loaded.data.title };
}

/** Depends on who is signed in, so it streams in on its own. */
async function Favorite({ listing }: { listing: ListingRow }) {
  const viewer = await getViewer();
  if (!viewer) {
    return (
      <Link href={`/sign-in?next=${encodeURIComponent(`/listings/${listing.listing_id}`)}`} className={buttonClass("secondary")}>
        Sign in to save this place
      </Link>
    );
  }
  const supabase = await createClient();
  const { data } = await supabase
    .from("favorites")
    .select("id")
    .eq(listing.kind === "bed" ? "bed_id" : "unit_id", listing.listing_id)
    .limit(1);
  return <FavoriteButton listingId={listing.listing_id} saved={Boolean(data && data.length > 0)} />;
}

function NotListed() {
  return (
    <>
      <PageHeading title="This place is not listed right now" lead="It may have been rented or reserved, or the address may be mistyped." />
      <Link href="/search" className="text-brand underline underline-offset-2">
        See the places you can rent now
      </Link>
    </>
  );
}

async function Listing({ params }: Pick<PageProps<"/listings/[id]">, "params">) {
  const { id } = await params;
  const loaded = await loadListing(id);
  if (!loaded.ok) return <LoadProblem reason={loaded.reason} />;
  const listing = loaded.data;
  if (!listing) return <NotListed />;

  const [photos, cost, policy] = await Promise.all([getListingPhotos(listing), getMoveInCost(listing), listing.books_online ? getActivePolicy() : null]);
  // Rule 42: "Book now" when the place can be booked online and this site can take the payment; otherwise "Apply".
  const canBook = listing.books_online && policy !== null && onlinePayment().on;
  const base = supabaseConfigured() ? publicEnv().supabaseUrl : null;
  const included = lines(listing.inclusions);
  const point = mapPoints([listing]);
  const next = (step: string) => `/listings/${listing.listing_id}/${step}`;

  return (
    <article className="space-y-6">
      <PageHeading
        title={listing.title}
        lead={`${listing.kind === "bed" ? "Bed in a shared room" : UNIT_TYPE_LABELS[listing.unit_type]}${listing.area ? ` · ${listing.area}` : ""}`}
      />

      {photos.length === 0 ? null : (
        <ul className="grid gap-2 sm:grid-cols-2" aria-label="Photos">
          {photos.map((photo, index) => {
            const url = publicPhotoUrl(base, photo.path);
            if (!url) return null;
            return (
              <li key={photo.id} className={index === 0 ? "sm:col-span-2" : ""}>
                <figure>
                  {/* eslint-disable-next-line @next/next/no-img-element -- resized at upload; no image optimizer in the path */}
                  <img
                    src={url}
                    alt={photo.caption || `Photo ${index + 1} of ${listing.title}`}
                    loading={index === 0 ? "eager" : "lazy"}
                    decoding="async"
                    className={`w-full rounded-lg object-cover ${index === 0 ? "aspect-[16/10]" : "aspect-[4/3]"}`}
                  />
                  {photo.caption ? <figcaption className="mt-1 text-xs text-muted">{photo.caption}</figcaption> : null}
                </figure>
              </li>
            );
          })}
        </ul>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          <section aria-labelledby="about-heading">
            <h2 id="about-heading" className="text-lg font-medium">
              About this place
            </h2>
            <p className="mt-2 whitespace-pre-line">{listing.description}</p>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              {listing.floor_area_sqm !== null ? (
                <>
                  <dt className="text-muted">Floor area</dt>
                  <dd>{Number(listing.floor_area_sqm)} m²</dd>
                </>
              ) : null}
              {listing.capacity !== null ? (
                <>
                  <dt className="text-muted">{listing.kind === "bed" ? "Room shared by up to" : "Fits up to"}</dt>
                  <dd>
                    {listing.capacity} {listing.capacity === 1 ? "person" : "people"}
                  </dd>
                </>
              ) : null}
              {listing.address ? (
                <>
                  <dt className="text-muted">Address</dt>
                  <dd className="whitespace-pre-line">{listing.address}</dd>
                </>
              ) : null}
            </dl>
          </section>

          {included.length > 0 ? (
            <section aria-labelledby="included-heading">
              <h2 id="included-heading" className="text-lg font-medium">
                What is included
              </h2>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {included.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          ) : null}

          {listing.house_rules ? (
            <section aria-labelledby="rules-heading">
              <h2 id="rules-heading" className="text-lg font-medium">
                House rules
              </h2>
              <p className="mt-2 whitespace-pre-line">{listing.house_rules}</p>
            </section>
          ) : null}

          {point.length > 0 ? (
            <section aria-labelledby="map-heading" className="space-y-2">
              <h2 id="map-heading" className="text-lg font-medium">
                Where it is
              </h2>
              <MapLoader points={point} />
            </section>
          ) : null}
        </div>

        <aside className="space-y-4">
          <Card className="space-y-3">
            <p className="text-xl font-semibold">{rentText(listing)}</p>
            <p className="text-sm">{availabilityText(listing)}</p>
            <div className="flex flex-col gap-2">
              {canBook ? (
                <Link href={next("book")} className={buttonClass("primary")}>
                  Book now
                </Link>
              ) : (
                <Link href={next("apply")} className={buttonClass("primary")}>
                  Apply
                </Link>
              )}
              <Link href={next("ask")} className={buttonClass("secondary")}>
                Ask a question
              </Link>
              <Link href={next("viewing")} className={buttonClass("secondary")}>
                Schedule a viewing
              </Link>
            </div>
            {listing.books_online && !canBook ? (
              <p className="text-sm text-muted">Online booking and online payment are not available on this site right now. Apply instead: it is free, and our staff will contact you.</p>
            ) : null}
            <Suspense fallback={<p className="min-h-11 text-sm text-muted">Checking your saved places…</p>}>
              <Favorite listing={listing} />
            </Suspense>
          </Card>

          <Card className="space-y-3">
            <h2 className="text-lg font-medium">Cost to move in</h2>
            <CostBreakdown cost={cost} />
          </Card>
        </aside>
      </div>
    </article>
  );
}

export default function ListingPage({ params }: PageProps<"/listings/[id]">) {
  return (
    <Suspense fallback={<Loading label="Loading the listing…" />}>
      <Listing params={params} />
    </Suspense>
  );
}
