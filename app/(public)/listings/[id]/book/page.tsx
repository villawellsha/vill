import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CostBreakdown } from "@/components/listings/cost-breakdown";
import { LoadProblem } from "@/components/listings/results";
import { Card, Loading, Notice, PageHeading, buttonClass } from "@/components/ui";
import { getViewer } from "@/lib/auth/session";
import { policyLines } from "@/lib/bookings/policy";
import { formatManilaDay, manilaDate } from "@/lib/dates";
import { expireStale, getActivePolicy, getListing, getMoveInCost } from "@/lib/listings/queries";
import { formatPesos } from "@/lib/money";
import { onlinePayment } from "@/lib/payments/availability";
import { createClient } from "@/lib/supabase/server";
import { BookForm } from "./book-form";

export const metadata: Metadata = { title: "Book now", robots: { index: false } };

async function Book({ params }: Pick<PageProps<"/listings/[id]/book">, "params">) {
  const { id } = await params;
  // A checkout someone left unpaid is closed first, so its place is back on show (SPEC §12.1).
  await expireStale();
  const [loaded, viewer, policy] = await Promise.all([getListing(id), getViewer(), getActivePolicy()]);
  if (!loaded.ok) return <LoadProblem reason={loaded.reason} />;
  const listing = loaded.data;
  if (!listing) {
    return (
      <>
        <PageHeading title="This place is not listed right now" lead="It may have just been reserved or rented, so it cannot be booked." />
        <p className="mb-3 text-sm">If you started paying for it yourself, your booking is under My bookings in your account.</p>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Link href="/account/bookings" className="text-brand underline underline-offset-2">
            My bookings
          </Link>
          <Link href="/search" className="text-brand underline underline-offset-2">
            See the places you can rent now
          </Link>
        </div>
      </>
    );
  }
  const back = (
    <p>
      <Link href={`/listings/${listing.listing_id}`} className="text-brand underline underline-offset-2">
        Back to the listing
      </Link>
    </p>
  );
  const online = onlinePayment();
  const cost = await getMoveInCost(listing);

  // Rule 42: otherwise the visitor applies instead, with no payment.
  if (!listing.books_online || !online.on || !policy || !cost || cost.holding_fee_centavos <= 0) {
    return (
      <div className="max-w-2xl space-y-4">
        <PageHeading title="Book this place" lead={listing.title} />
        <Notice>
          {listing.books_online
            ? "Online booking and online payment are not available on this site right now. You can apply for this place instead: applying is free, and our staff will contact you."
            : "This place is not booked online. You can apply for it instead: applying is free, and our staff will contact you."}
        </Notice>
        <Link href={`/listings/${listing.listing_id}/apply`} className={buttonClass("primary")}>
          Apply
        </Link>
        {back}
      </div>
    );
  }
  if (!viewer) {
    const next = encodeURIComponent(`/listings/${listing.listing_id}/book`);
    return (
      <div className="max-w-2xl space-y-4">
        <PageHeading title="Book this place" lead={listing.title} />
        <Notice>Sign in to book. Your booking code, and everything about your booking, is kept in your account.</Notice>
        <div className="flex flex-wrap gap-2">
          <Link href={`/sign-in?next=${next}`} className={buttonClass("primary")}>
            Sign in
          </Link>
          <Link href="/sign-up" className={buttonClass("secondary")}>
            Create an account
          </Link>
        </div>
        {back}
      </div>
    );
  }

  const supabase = await createClient();
  const open = supabase.from("applications").select("desired_move_in").eq("applicant_id", viewer.id).in("status", ["submitted", "under_review"]);
  const { data: applications } = await (listing.kind === "bed" ? open.eq("bed_id", listing.listing_id) : open.eq("unit_id", listing.listing_id)).limit(1);
  const application = applications?.[0] ?? null;
  const today = manilaDate(new Date());

  return (
    <div className="max-w-2xl space-y-4">
      <PageHeading
        title="Book this place"
        lead={`${listing.title}. Paying the holding fee of ${formatPesos(cost.holding_fee_centavos)} reserves it for you. The fee counts toward your first month's rent.`}
      />
      <Card>
        <BookForm
          listingId={listing.listing_id}
          viewerId={viewer.id}
          expectedFeeCentavos={cost.holding_fee_centavos}
          feeText={formatPesos(cost.holding_fee_centavos)}
          defaultMoveIn={listing.available_from && listing.available_from > today ? listing.available_from : ""}
          usesApplication={application ? formatManilaDay(application.desired_move_in) : null}
          policyName={policy.name}
          policyLines={policyLines(policy.tiers)}
          review={<CostBreakdown cost={cost} />}
        />
      </Card>
      <p className="text-sm text-muted">We use the name, mobile number and email address in your account to reach you. Check them under My account.</p>
      {back}
    </div>
  );
}

export default function BookPage({ params }: PageProps<"/listings/[id]/book">) {
  return (
    <Suspense fallback={<Loading />}>
      <Book params={params} />
    </Suspense>
  );
}
