import type { Metadata } from "next";
import { EmptyState, Notice, PageHeader, TextLink } from "@/components/admin/ui";
import { getInquiry } from "@/lib/repo/inquiries";
import { listPackages } from "@/lib/repo/packages";
import { fmtTime, isValidDate } from "@/lib/time";
import { OCCASION_SLUGS } from "@/lib/types";
import { NewBookingForm, type Prefill } from "./new-booking-form";

export const metadata: Metadata = { title: "New booking" };

export default async function NewBookingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const one = (k: string, max = 200) => (typeof sp[k] === "string" && sp[k] ? (sp[k] as string).slice(0, max) : undefined);
  const packages = await listPackages();
  const date = one("date");
  const occasion = one("occasion");
  const inquiryId = Number(one("inquiry"));
  const inquiry = Number.isInteger(inquiryId) && inquiryId > 0 ? await getInquiry(inquiryId) : null;
  const prefill: Prefill = {
    date: date && isValidDate(date) ? date : undefined,
    name: one("name", 80),
    mobile: one("mobile", 20),
    email: one("email", 120),
    occasion: occasion && (OCCASION_SLUGS as string[]).includes(occasion) ? occasion : undefined,
    pax: one("pax", 5),
    requests: one("requests", 1000),
    inquiry: inquiry ? String(inquiry.id) : undefined,
  };
  // Start on a package that suits the occasion, if one was given.
  const match = packages.find((p) => p.active && prefill.occasion && p.occasions.includes(prefill.occasion));
  if (match) prefill.package_id = match.id;

  return (
    <>
      <p className="mb-3 text-sm">
        <TextLink href="/admin/bookings">← All bookings</TextLink>
      </p>
      <PageHeader title="New booking" description="For phone, walk-in, Facebook and Airbnb bookings." />
      {inquiry ? (
        <Notice tone="info" className="mb-4 max-w-3xl">
          Converting the {inquiry.type} inquiry from {inquiry.name}. Saving marks that inquiry as won.
        </Notice>
      ) : null}
      {packages.length === 0 ? (
        <EmptyState title="Add a package first.">
          <span>A booking needs a package to take its times and price from.</span>
          <TextLink href="/admin/packages/new">Create a package</TextLink>
        </EmptyState>
      ) : (
        <>
          <p className="mb-4 max-w-3xl text-sm text-muted-foreground">
            The date is checked against every confirmed booking and blackout. A clash is refused and you are told what holds the date.
          </p>
          <NewBookingForm
            packages={packages.map((p) => ({
              id: p.id,
              name: p.name,
              kind: p.kind,
              max_pax: p.max_pax,
              included_pax: p.included_pax,
              active: p.active,
              window:
                p.kind === "stay"
                  ? `Check-in ${fmtTime(p.start_time)}, check-out ${fmtTime(p.end_time)}`
                  : `${fmtTime(p.start_time)} – ${fmtTime(p.end_time)}${p.end_day_offset ? " (next day)" : ""}`,
            }))}
            prefill={prefill}
          />
        </>
      )}
    </>
  );
}
