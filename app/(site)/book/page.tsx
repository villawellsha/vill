import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { EmptyNote, PageIntro } from "@/components/site/section";
import { ButtonLink } from "@/components/ui/button";
import { site } from "@/content/site";
import { listPackages } from "@/lib/catalog";
import { isDate, manilaToday } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { BookingForm } from "./booking-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Book", description: "Reserve your date at Villa Wellsha with a GCash deposit." };

type Search = { package?: string; slot?: string; date?: string };

export default async function BookPage({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const db = await getDb();
  const packages = (await listPackages(db, { activeOnly: true })).filter((p) => p.slots.length > 0);
  const settings = await getSettings(db);

  if (packages.length === 0) {
    return (
      <>
        <PageIntro eyebrow="Book" title="Reserve your date" />
        <div className="mx-auto max-w-6xl px-4 py-14 md:px-6">
          <EmptyNote title="Online booking is not open yet">
            <p>Packages are still being set up. Please call {site.mobile} and we will reserve your date for you.</p>
            <ButtonLink href="/contact" className="mt-6">Contact us</ButtonLink>
          </EmptyNote>
        </div>
      </>
    );
  }

  const pkg = packages.find((p) => p.code === params.package);
  const slot = pkg?.slots.find((s) => String(s.id) === params.slot);
  return (
    <BookingForm
      packages={packages.map((p) => ({
        id: p.id, code: p.code, name: p.name, group: p.group_name, summary: p.summary,
        pricing: p.pricing, price: p.price, base_guests: p.base_guests, extra_guest_fee: p.extra_guest_fee,
        min_guests: p.min_guests, max_guests: p.max_guests, damage_deposit: p.damage_deposit,
        slots: p.slots.map((s) => ({ id: s.id, label: s.label, start: s.start_time, end: s.end_time, nextDay: s.ends_next_day === 1 })),
      }))}
      terms={{ depositPercent: settings.depositPercent, fullPaymentDays: settings.fullPaymentDays, maxDaysAhead: settings.maxDaysAhead }}
      gcash={{ number: settings.gcashNumber, name: settings.gcashName }}
      today={manilaToday()}
      occasions={site.occasions}
      idempotencyKey={randomUUID()}
      initial={{ packageCode: pkg?.code ?? null, slotId: slot?.id ?? null, date: params.date && isDate(params.date) ? params.date : null }}
    />
  );
}
