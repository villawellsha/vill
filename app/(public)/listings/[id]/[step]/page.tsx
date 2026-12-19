import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Loading, Notice, PageHeading, buttonClass } from "@/components/ui";
import { isUuid } from "@/lib/inventory/ids";

export const metadata: Metadata = { title: "Coming next", robots: { index: false } };

/**
 * "Apply", "Ask a question" and "Schedule a viewing" are built in the next
 * steps (SPEC §9, steps 7 and 8). Until then each button leads here, to a
 * page that says so plainly, instead of to a dead link or a form that sends
 * nothing.
 */
const STEPS: Record<string, { title: string; what: string }> = {
  apply: { title: "Apply for this place", what: "Applying online" },
  ask: { title: "Ask a question", what: "Sending a question" },
  viewing: { title: "Schedule a viewing", what: "Booking a viewing" },
};

async function ComingNext({ params }: Pick<PageProps<"/listings/[id]/[step]">, "params">) {
  const { id, step } = await params;
  const known = STEPS[step];
  if (!known || !isUuid(id)) notFound();
  return (
    <div className="space-y-4">
      <PageHeading title={known.title} />
      <Notice>
        {known.what} is coming in the next step of this site and is not open yet. Nothing was sent, and nothing was saved.
      </Notice>
      <p>
        <Link href={`/listings/${id}`} className={buttonClass("secondary")}>
          Back to the listing
        </Link>
      </p>
    </div>
  );
}

export default function ComingNextPage({ params }: PageProps<"/listings/[id]/[step]">) {
  return (
    <Suspense fallback={<Loading />}>
      <ComingNext params={params} />
    </Suspense>
  );
}
