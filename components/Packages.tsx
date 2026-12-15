import Image from "next/image";
import { site } from "@/content/site";
import type { LivePackage } from "@/lib/booking";
import { filled, visible } from "@/lib/content";
import { clockTime } from "@/lib/dates";
import type { LivePackages } from "@/lib/packages";
import { DateCheck } from "./DateCheck";
import { CheckIcon } from "./Icons";
import { SectionHeader } from "./Sections";

const { pricing, booking } = site;

/**
 * The Packages section. With packages from the booking system it shows those
 * (names, prices, guest limits, slots and inclusions as entered there) and
 * the "check your date" control. With `live` null (link off, booking system
 * silent with no earlier copy, or no packages) it shows the content file.
 */
export function Pricing({ live }: { live: LivePackages | null }) {
  return live ? <LivePackagesSection live={live} /> : <ContentPackages />;
}

/**
 * The owner's own picture for each package, copied from the villa's live
 * booking site and keyed by the booking system's package code. A package with
 * no picture here simply shows without one.
 */
const PACKAGE_PHOTOS: Record<string, string> = {
  fra: "/photos/packages/fra.jpg",
  frb: "/photos/packages/frb.jpg",
  corp: "/photos/packages/corp.jpg",
  stay2: "/photos/packages/stay2.jpg",
  stay1: "/photos/packages/stay1.jpg",
  room: "/photos/packages/room.jpg",
};

function guestsLine(p: LivePackage): string {
  const { minGuests: min, maxGuests: max } = p;
  const fill = (template: string) =>
    template.replace("{min}", String(min)).replace("{max}", String(max));
  if (min && max)
    return fill(min === max ? booking.guestsExactly : booking.guestsBetween);
  if (max) return fill(booking.guestsUpTo);
  if (min) return fill(booking.guestsFrom);
  return "";
}

function LivePackagesSection({ live }: { live: LivePackages }) {
  return (
    <section
      id="packages"
      aria-labelledby="packages-heading"
      className="section"
    >
      <div className="container-page">
        <SectionHeader
          id="packages-heading"
          eyebrow={pricing.eyebrow}
          heading={booking.heading}
          intro={booking.intro}
        />
        <DateCheck copy={booking.dateCheck} />
        <ul className="mt-8 grid items-stretch gap-6 md:grid-cols-2 lg:grid-cols-3">
          {live.packages.map((p) => {
            const guests = guestsLine(p);
            const photo = PACKAGE_PHOTOS[p.code];
            return (
              <li
                key={p.code}
                className="flex min-w-0 flex-col overflow-hidden rounded-card border border-line bg-surface"
              >
                {photo && (
                  <div className="relative aspect-[4/3] w-full">
                    <Image
                      src={photo}
                      alt={p.name}
                      fill
                      sizes="(min-width: 1024px) 33vw, (min-width: 768px) 50vw, 100vw"
                      className="object-cover"
                    />
                  </div>
                )}
                <div className="flex min-w-0 flex-1 flex-col p-7 sm:p-8">
                  <h3 className="text-2xl font-semibold tracking-tight break-words">
                    {p.name}
                  </h3>
                  {p.summary && <p className="mt-2 text-muted">{p.summary}</p>}
                  <p
                    className={`mt-6 font-heading font-semibold tracking-tight break-words ${p.priceText ? "text-3xl sm:text-4xl" : "text-xl"}`}
                  >
                    {p.priceText || booking.noPriceNote}
                  </p>
                  {(guests || p.slots.length > 0) && (
                    <ul className="mt-4 space-y-1 text-muted">
                      {guests && <li>{guests}</li>}
                      {p.slots.map((slot) => (
                        <li key={`${slot.label}-${slot.start}-${slot.end}`}>
                          {slot.label && (
                            <span className="font-semibold text-ink">
                              {slot.label}:{" "}
                            </span>
                          )}
                          {clockTime(slot.start)} {booking.timeTo}{" "}
                          {clockTime(slot.end)}
                          {slot.endsNextDay && ` ${booking.nextDay}`}
                        </li>
                      ))}
                    </ul>
                  )}
                  {p.inclusions.length > 0 && (
                    <ul className="mt-6 space-y-3 border-t border-line pt-6">
                      {p.inclusions.map((line) => (
                        <li key={line} className="flex gap-3">
                          <CheckIcon className="mt-0.5 size-5 shrink-0 text-accent" />
                          <span className="min-w-0 break-words">{line}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-auto pt-8">
                    <a href={p.bookUrl} className="btn btn-primary w-full">
                      {booking.bookCta}
                      <span className="sr-only">: {p.name}</span>
                    </a>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        <p className="mt-6 text-base text-muted">
          {booking.sourceNote}
          {live.asOf && (
            <span className="font-semibold text-gold">
              {", "}
              {booking.asOfLabel} {live.asOf}
            </span>
          )}
        </p>
      </div>
    </section>
  );
}

/** The section as the content file describes it. Unchanged from before the booking link. */
function ContentPackages() {
  if (visible.tiers.length === 0) return null;
  return (
    <section
      id="packages"
      aria-labelledby="packages-heading"
      className="section"
    >
      <div className="container-page">
        <SectionHeader
          id="packages-heading"
          eyebrow={pricing.eyebrow}
          heading={pricing.heading}
          intro={pricing.intro}
        />
        <ul className="mt-14 grid items-stretch gap-6 lg:grid-cols-3 lg:gap-5">
          {visible.tiers.map((tier) => {
            const hasPrice = filled(tier.price);
            return (
              <li
                key={tier.name}
                className={
                  tier.popular
                    ? "on-accent relative flex flex-col rounded-card bg-accent p-7 text-on-accent shadow-xl shadow-accent/20 sm:p-9 lg:-my-5 lg:py-12"
                    : "relative flex flex-col rounded-card border border-line bg-surface p-7 sm:p-8"
                }
              >
                {tier.popular && (
                  <p className="mb-4 inline-flex self-start rounded-full bg-on-accent px-3 py-1 text-sm font-bold uppercase tracking-wider text-accent">
                    Most popular
                  </p>
                )}
                <h3
                  className={
                    tier.popular
                      ? "text-3xl font-semibold tracking-tight"
                      : "text-2xl font-semibold tracking-tight"
                  }
                >
                  {tier.name}
                </h3>
                {filled(tier.forWho) && (
                  <p
                    className={
                      tier.popular
                        ? "mt-2 text-on-accent/90"
                        : "mt-2 text-muted"
                    }
                  >
                    {tier.forWho}
                  </p>
                )}
                <p
                  className={`mt-6 font-heading font-semibold tracking-tight ${hasPrice ? "text-4xl" : "text-xl"}`}
                >
                  {hasPrice ? tier.price : tier.priceNote}
                </p>
                {hasPrice && filled(tier.priceNote) && (
                  <p
                    className={
                      tier.popular
                        ? "mt-1 text-on-accent/90"
                        : "mt-1 text-muted"
                    }
                  >
                    {tier.priceNote}
                  </p>
                )}
                {tier.bullets.length > 0 && (
                  <ul
                    className={`mt-6 space-y-3 border-t pt-6 ${tier.popular ? "border-on-accent/25" : "border-line"}`}
                  >
                    {tier.bullets.map((bullet) => (
                      <li key={bullet} className="flex gap-3">
                        <CheckIcon
                          className={`mt-0.5 size-5 shrink-0 ${tier.popular ? "" : "text-accent"}`}
                        />
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-auto pt-8">
                  <a
                    href="#contact"
                    className={`btn w-full ${tier.popular ? "btn-inverse" : "btn-secondary"}`}
                  >
                    {tier.cta}
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
