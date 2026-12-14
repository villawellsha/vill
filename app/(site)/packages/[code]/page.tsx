import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Check, ChevronLeft, Clock, Door, Users } from "@/components/icons";
import { PriceCalculator } from "@/components/site/price-calculator";
import { ButtonLink } from "@/components/ui/button";
import { site } from "@/content/site";
import { getPackageByCode, spacesLabel } from "@/lib/catalog";
import { formatSlotTimes } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { guestsLabel, peso } from "@/lib/format";
import { priceLabel } from "@/lib/pricing";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const pkg = await getPackageByCode(await getDb(), (await params).code, { activeOnly: true });
  return pkg ? { title: pkg.name, description: pkg.summary } : { title: "Package not found" };
}

export default async function PackagePage({ params }: Props) {
  const db = await getDb();
  const pkg = await getPackageByCode(db, (await params).code, { activeOnly: true });
  if (!pkg) notFound();
  const settings = await getSettings(db);
  const adjustable = pkg.pricing !== "flat" && pkg.max_guests > pkg.min_guests;

  return (
    <div className="mx-auto max-w-6xl px-4 pb-28 pt-6 md:px-6 md:pb-24 md:pt-10">
      <Link href="/packages" className="inline-flex items-center gap-1 py-2 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ChevronLeft width={16} height={16} /> All packages
      </Link>
      <div className="mt-4 grid gap-10 lg:grid-cols-[1.25fr_0.75fr] lg:gap-14">
        <div>
          <div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-secondary">
            {pkg.image && <Image src={pkg.image} alt={`Placeholder for a photo of ${pkg.name}`} fill priority sizes="(min-width: 1024px) 700px, 100vw" className="object-cover" />}
          </div>
          <p className="eyebrow mt-8 text-primary">{site.groups[pkg.group_name].title}</p>
          <h1 className="display mt-3 text-[2.25rem] md:text-[3.25rem]">{pkg.name}</h1>
          <p className="mt-4 text-lg text-muted-foreground">{pkg.summary}</p>

          <dl className="mt-8 grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-border bg-card p-4">
              <dt className="flex items-center gap-2 text-sm text-muted-foreground"><Users width={18} height={18} /> Guests</dt>
              <dd className="mt-1 font-semibold">{guestsLabel(pkg.min_guests, pkg.max_guests)}</dd>
            </div>
            <div className="rounded-xl border border-border bg-card p-4 sm:col-span-2">
              <dt className="flex items-center gap-2 text-sm text-muted-foreground"><Door width={18} height={18} /> Spaces reserved for you</dt>
              <dd className="mt-1 font-semibold">{spacesLabel(pkg)}</dd>
            </div>
          </dl>

          <h2 className="display mt-12 text-2xl md:text-3xl">Time slots</h2>
          {pkg.slots.length === 0 ? (
            <p className="mt-4 text-muted-foreground">No time slots are open for this package right now. Please call {site.mobile}.</p>
          ) : (
            <ul className="mt-4 divide-y divide-border rounded-xl border border-border bg-card">
              {pkg.slots.map((slot) => (
                <li key={slot.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <span className="flex items-center gap-2 font-medium"><Clock className="text-primary" width={18} height={18} />{slot.label}</span>
                  <span className="tabular text-right">{formatSlotTimes(slot.start_time, slot.end_time, slot.ends_next_day)}</span>
                </li>
              ))}
            </ul>
          )}

          {pkg.inclusionList.length > 0 && (
            <>
              <h2 className="display mt-12 text-2xl md:text-3xl">What is included</h2>
              <ul className="mt-4 space-y-3">
                {pkg.inclusionList.map((item) => (
                  <li key={item} className="flex gap-3"><Check className="mt-0.5 shrink-0 text-ok" />{item}</li>
                ))}
              </ul>
            </>
          )}

          <h2 className="display mt-12 text-2xl md:text-3xl">Payment terms</h2>
          <ul className="mt-4 list-disc space-y-2 pl-5 text-muted-foreground marker:text-primary">
            {site.paymentTerms.map((term) => (<li key={term}>{term}</li>))}
            <li>{site.cancellationPolicy}</li>
          </ul>
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="rounded-xl border border-border bg-muted/70 p-5 md:p-6">
            <p className="text-sm text-muted-foreground">Price</p>
            <p className="tabular display mt-1 text-4xl">{priceLabel(pkg)}</p>
            {pkg.pricing === "base_plus_extra" && pkg.extra_guest_fee ? (
              <p className="mt-2 text-sm text-muted-foreground">Each extra guest, up to {pkg.max_guests}: {peso(pkg.extra_guest_fee)}</p>
            ) : null}
            {pkg.pricing === "flat" && (
              <p className="mt-2 text-sm text-muted-foreground">{settings.depositPercent}% deposit to reserve: <span className="tabular font-semibold text-foreground">{peso(Math.ceil((pkg.price * settings.depositPercent) / 100))}</span></p>
            )}
            <p className="mt-2 text-sm text-muted-foreground">Refundable damage deposit: <span className="tabular font-semibold text-foreground">{peso(pkg.damage_deposit)}</span> (not part of the price)</p>
            {adjustable && <div className="mt-5"><PriceCalculator pkg={pkg} depositPercent={settings.depositPercent} /></div>}
            <div className="mt-6 hidden gap-3 md:grid">
              <ButtonLink href={`/book?package=${pkg.code}`} size="lg">Book this package</ButtonLink>
              <ButtonLink href={`/availability?package=${pkg.code}`} variant="outline" size="lg">Check availability</ButtonLink>
            </div>
          </div>
        </aside>
      </div>

      {/* Pinned on phones, in reach of the thumb. */}
      <div className="pb-safe fixed inset-x-0 bottom-0 z-30 grid grid-cols-2 gap-2 border-t border-border bg-background/95 px-4 pt-3 backdrop-blur md:hidden">
        <ButtonLink href={`/availability?package=${pkg.code}`} variant="outline" className="h-12 px-2">Check dates</ButtonLink>
        <ButtonLink href={`/book?package=${pkg.code}`} className="h-12 px-2">Book this</ButtonLink>
      </div>
    </div>
  );
}
