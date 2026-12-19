import Link from "next/link";
import { publicEnv, supabaseConfigured } from "@/lib/env";
import { publicPhotoUrl } from "@/lib/inventory/media";
import { availabilityText, rentText } from "@/lib/listings/present";
import { CATEGORY_LABELS } from "@/lib/listings/search";
import type { ListingRow } from "@/lib/supabase/database.types";

export function ListingCard({ listing, children }: { listing: ListingRow; children?: React.ReactNode }) {
  const photo = publicPhotoUrl(supabaseConfigured() ? publicEnv().supabaseUrl : null, listing.cover_path);
  return (
    <article className="flex h-full flex-col overflow-hidden rounded-lg border border-line bg-paper">
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- a small copy made at upload; no image optimizer in the path
        <img src={photo} alt="" loading="lazy" decoding="async" width={480} height={360} className="aspect-[4/3] w-full object-cover" />
      ) : (
        <div className="flex aspect-[4/3] w-full items-center justify-center bg-wash text-sm text-muted">No photo</div>
      )}
      <div className="flex flex-1 flex-col gap-1 p-4">
        <h3 className="font-medium">
          <Link href={`/listings/${listing.listing_id}`} className="text-brand underline underline-offset-2">
            {listing.title}
          </Link>
        </h3>
        <p className="text-sm text-muted">
          {CATEGORY_LABELS[listing.category]}
          {listing.area ? ` · ${listing.area}` : ""}
        </p>
        <p className="font-medium">{rentText(listing)}</p>
        <p className="text-sm">{availabilityText(listing)}</p>
        {children ? <div className="mt-auto pt-2">{children}</div> : null}
      </div>
    </article>
  );
}

export function ListingGrid({ listings }: { listings: ListingRow[] }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {listings.map((listing) => (
        <li key={listing.listing_id}>
          <ListingCard listing={listing} />
        </li>
      ))}
    </ul>
  );
}
