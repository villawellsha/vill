import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FieldsForm, type FormField } from "@/components/forms/fields-form";
import { LoadProblem } from "@/components/listings/results";
import { Card, EmptyState, Loading, PageHeading, buttonClass } from "@/components/ui";
import { getViewer } from "@/lib/auth/session";
import { formatManilaDay, manilaDate } from "@/lib/dates";
import { bookViewingAction } from "@/lib/leads/actions";
import { slotClock } from "@/lib/leads/slots";
import { getListing, getOpenViewingSlots } from "@/lib/listings/queries";

export const metadata: Metadata = { title: "Schedule a viewing", robots: { index: false } };

async function Viewing({ params }: Pick<PageProps<"/listings/[id]/viewing">, "params">) {
  const { id } = await params;
  const [loaded, viewer] = await Promise.all([getListing(id), getViewer()]);
  if (!loaded.ok) return <LoadProblem reason={loaded.reason} />;
  const listing = loaded.data;
  if (!listing) {
    return (
      <>
        <PageHeading title="This place is not listed right now" lead="It may have been rented or reserved, so a viewing cannot be booked." />
        <Link href="/search" className="text-brand underline underline-offset-2">
          See the places you can rent now
        </Link>
      </>
    );
  }
  const slots = await getOpenViewingSlots(listing.listing_id);
  const back = (
    <p>
      <Link href={`/listings/${listing.listing_id}`} className="text-brand underline underline-offset-2">
        Back to the listing
      </Link>
    </p>
  );
  if (!slots.ok) return <LoadProblem reason={slots.reason} />;
  if (slots.data.length === 0) {
    return (
      <div className="max-w-2xl space-y-4">
        <PageHeading title="Schedule a viewing" lead={listing.title} />
        <EmptyState title="No viewing times are open right now">Ask a question instead and our staff will arrange a time with you.</EmptyState>
        <p>
          <Link href={`/listings/${listing.listing_id}/ask`} className={buttonClass("secondary")}>
            Ask a question
          </Link>
        </p>
        {back}
      </div>
    );
  }

  const fields: FormField[] = [
    {
      name: "slot_id",
      label: "Viewing time (Manila time)",
      kind: "select",
      wide: true,
      emptyLabel: "Choose a time",
      options: slots.data.map((slot) => ({
        value: slot.slot_id,
        label: `${formatManilaDay(manilaDate(new Date(slot.starts_at)))}, ${slotClock(slot.starts_at, slot.ends_at)} (${slot.places_left} ${slot.places_left === 1 ? "place" : "places"} left)`,
      })),
    },
    { name: "name", label: "Your name", kind: "text", maxLength: 200, autoComplete: "name" },
    { name: "mobile", label: "Mobile number", kind: "tel", maxLength: 40, autoComplete: "tel", hint: "A mobile number or an email address, so that we can reach you." },
    { name: "email", label: "Email address", kind: "email", maxLength: 320, autoComplete: "email", optional: true },
    { name: "message", label: "Anything we should know", kind: "textarea", maxLength: 2000, wide: true, optional: true },
  ];

  return (
    <div className="max-w-2xl space-y-4">
      <PageHeading title="Schedule a viewing" lead={`See ${listing.title} in person. Choose a time and tell us how to reach you.`} />
      <Card>
        <FieldsForm
          action={bookViewingAction}
          fields={fields}
          values={{ name: viewer?.fullName ?? "", mobile: viewer?.mobile ?? "", email: viewer?.email ?? "" }}
          hidden={{ listing_id: listing.listing_id }}
          submitLabel="Book this viewing"
          pendingLabel="Booking…"
          idPrefix="viewing"
          consent
          doneMessageOnly
        />
      </Card>
      {back}
    </div>
  );
}

export default function ViewingPage({ params }: PageProps<"/listings/[id]/viewing">) {
  return (
    <Suspense fallback={<Loading />}>
      <Viewing params={params} />
    </Suspense>
  );
}
