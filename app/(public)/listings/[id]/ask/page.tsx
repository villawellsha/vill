import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FieldsForm, type FormField } from "@/components/forms/fields-form";
import { LoadProblem } from "@/components/listings/results";
import { Card, Loading, PageHeading } from "@/components/ui";
import { getViewer } from "@/lib/auth/session";
import { askAction } from "@/lib/leads/actions";
import { getListing } from "@/lib/listings/queries";

export const metadata: Metadata = { title: "Ask a question", robots: { index: false } };

const CONTACT_FIELDS: FormField[] = [
  { name: "name", label: "Your name", kind: "text", maxLength: 200, autoComplete: "name" },
  { name: "mobile", label: "Mobile number", kind: "tel", maxLength: 40, autoComplete: "tel", hint: "A mobile number or an email address, so that we can reply." },
  { name: "email", label: "Email address", kind: "email", maxLength: 320, autoComplete: "email", optional: true },
];

async function Ask({ params }: Pick<PageProps<"/listings/[id]/ask">, "params">) {
  const { id } = await params;
  const [loaded, viewer] = await Promise.all([getListing(id), getViewer()]);
  if (!loaded.ok) return <LoadProblem reason={loaded.reason} />;
  const listing = loaded.data;
  if (!listing) {
    return (
      <>
        <PageHeading title="This place is not listed right now" lead="It may have been rented or reserved, so a question about it cannot be sent." />
        <Link href="/search" className="text-brand underline underline-offset-2">
          See the places you can rent now
        </Link>
      </>
    );
  }
  return (
    <div className="max-w-2xl space-y-4">
      <PageHeading title="Ask a question" lead={`About ${listing.title}. Our staff will reply by phone, text or email.`} />
      <Card>
        <FieldsForm
          action={askAction}
          fields={[...CONTACT_FIELDS, { name: "message", label: "Your question", kind: "textarea", maxLength: 2000, wide: true }]}
          values={{ name: viewer?.fullName ?? "", mobile: viewer?.mobile ?? "", email: viewer?.email ?? "" }}
          hidden={{ listing_id: listing.listing_id }}
          submitLabel="Send question"
          pendingLabel="Sending…"
          idPrefix="ask"
          consent
          doneMessageOnly
        />
      </Card>
      <p>
        <Link href={`/listings/${listing.listing_id}`} className="text-brand underline underline-offset-2">
          Back to the listing
        </Link>
      </p>
    </div>
  );
}

export default function AskPage({ params }: PageProps<"/listings/[id]/ask">) {
  return (
    <Suspense fallback={<Loading />}>
      <Ask params={params} />
    </Suspense>
  );
}
