import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FieldsForm, type FormField } from "@/components/forms/fields-form";
import { PrivateFileField } from "@/components/forms/private-file-field";
import { LoadProblem } from "@/components/listings/results";
import { Card, Loading, Notice, PageHeading, buttonClass } from "@/components/ui";
import { getViewer } from "@/lib/auth/session";
import { applyAction } from "@/lib/bookings/actions";
import { manilaDate } from "@/lib/dates";
import { getListing } from "@/lib/listings/queries";

export const metadata: Metadata = { title: "Apply", robots: { index: false } };

const FIELDS: FormField[] = [
  { name: "move_in", label: "Move-in date you want", kind: "date" },
  { name: "stay_months", label: "Months you plan to stay", kind: "number", optional: true },
  { name: "occupants", label: "People who will live there", kind: "number", hint: "Count yourself." },
  { name: "employer", label: "Employer, business or school", kind: "text", maxLength: 300, optional: true },
];

async function Apply({ params }: Pick<PageProps<"/listings/[id]/apply">, "params">) {
  const { id } = await params;
  const [loaded, viewer] = await Promise.all([getListing(id), getViewer()]);
  if (!loaded.ok) return <LoadProblem reason={loaded.reason} />;
  const listing = loaded.data;
  if (!listing) {
    return (
      <>
        <PageHeading title="This place is not listed right now" lead="It may have been rented or reserved, so an application for it cannot be sent." />
        <Link href="/search" className="text-brand underline underline-offset-2">
          See the places you can rent now
        </Link>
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
  if (!viewer) {
    const next = encodeURIComponent(`/listings/${listing.listing_id}/apply`);
    return (
      <div className="max-w-2xl space-y-4">
        <PageHeading title="Apply for this place" lead={listing.title} />
        <Notice>Sign in to apply. You follow your application, and get our answer, in your account.</Notice>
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
  return (
    <div className="max-w-2xl space-y-4">
      <PageHeading title="Apply for this place" lead={`${listing.title}. Applying is free and does not reserve the place. Our staff review every application.`} />
      <Card>
        <FieldsForm
          action={applyAction}
          fields={FIELDS}
          values={{ move_in: listing.available_from && listing.available_from > manilaDate(new Date()) ? listing.available_from : "", occupants: "1" }}
          hidden={{ listing_id: listing.listing_id }}
          submitLabel="Send application"
          pendingLabel="Sending…"
          idPrefix="apply"
          consent
          doneMessageOnly
        >
          <PrivateFileField
            name="id_path"
            ownerId={viewer.id}
            folder="ids"
            id="apply-id-file"
            label="A photo or scan of a valid ID (optional now)"
            hint="JPG, PNG, WebP or PDF, under 8 MB. Only you and our office staff can open it. You can also add it later from your account."
          />
        </FieldsForm>
      </Card>
      <p className="text-sm text-muted">We use the name, mobile number and email address in your account to reach you. Check them under My account.</p>
      {back}
    </div>
  );
}

export default function ApplyPage({ params }: PageProps<"/listings/[id]/apply">) {
  return (
    <Suspense fallback={<Loading />}>
      <Apply params={params} />
    </Suspense>
  );
}
