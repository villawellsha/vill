import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AvailabilityCalendar } from "@/components/site/availability-calendar";
import { Img } from "@/components/site/img";
import { timeWindowLabel } from "@/components/site/package-card";
import { Eyebrow, Illustrative, PlaceholderTag } from "@/components/site/section";
import { peso } from "@/lib/pricing";
import { getPackageBySlug } from "@/lib/repo/packages";
import { unavailableDates } from "@/lib/services/bookings";
import { getSettings, parseInclusion } from "@/lib/site";
import { isValidMonth, monthOf, todayManila, WEEKDAY_NAMES } from "@/lib/time";
import { OCCASIONS } from "@/lib/types";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const pkg = await getPackageBySlug((await params).slug);
  if (!pkg || !pkg.active) return { title: "Package not found" };
  return {
    title: pkg.name,
    description: `${pkg.name} at Villa Wellsha, Novaliches: ${pkg.tagline} ${pkg.included_pax} guests included, up to ${pkg.max_pax}.`.slice(0, 160),
    alternates: { canonical: `/packages/${pkg.slug}` },
  };
}

export default async function PackagePage({ params, searchParams }: Props) {
  const pkg = await getPackageBySlug((await params).slug);
  if (!pkg || !pkg.active) notFound();
  const sp = await searchParams;
  const settings = await getSettings();
  const today = todayManila();
  const thisMonth = monthOf(today);
  const asked = Array.isArray(sp.month) ? sp.month[0] : sp.month;
  const month = asked && isValidMonth(asked) && asked >= thisMonth ? asked : thisMonth;
  const unavailable = await unavailableDates(pkg, month);
  const weekendNames = [...settings.weekend_days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEKDAY_NAMES[d]);
  const bookHref = `/book?kind=${pkg.kind}&pkg=${pkg.slug}`;
  const photos = pkg.photos.length ? pkg.photos : ["/images/stock/hero.jpg"];
  const inclusions = pkg.inclusions.map(parseInclusion);
  const sample = settings.rates_are_placeholder;

  return (
    <div className="container-page py-8 md:py-12">
      <nav aria-label="Breadcrumb" className="mb-5 text-sm text-muted-foreground">
        <Link href="/packages" className="inline-flex min-h-11 items-center underline underline-offset-4">
          ← All packages
        </Link>
      </nav>

      <div className="grid gap-3 md:grid-cols-4">
        {photos.slice(0, 5).map((src, i) => (
          <div key={src + i} className={`relative overflow-hidden rounded-lg bg-muted ${i === 0 ? "aspect-[3/2] md:col-span-4 md:aspect-[21/9]" : "aspect-[3/2]"}`}>
            <Img src={src} alt={src.startsWith("/images/stock/") ? `Illustrative photo for ${pkg.name}` : `${pkg.name} at Villa Wellsha, photo ${i + 1}`} fill priority={i === 0} sizes={i === 0 ? "(min-width: 1152px) 1088px, 100vw" : "(min-width: 768px) 25vw, 100vw"} className="object-cover" />
            {src.startsWith("/images/stock/") ? <Illustrative /> : null}
          </div>
        ))}
      </div>

      <div className="mt-10 grid gap-12 lg:grid-cols-[3fr_2fr]">
        <div>
          <Eyebrow>{pkg.kind === "stay" ? "Overnight stay" : "Event package"}</Eyebrow>
          <h1 className="text-4xl font-medium tracking-tight md:text-5xl">{pkg.name}</h1>
          <p className="mt-3 text-xl text-muted-foreground">{pkg.tagline}</p>
          <p className="mt-5 text-lg">{pkg.description}</p>
          {pkg.occasions.length ? (
            <p className="mt-4 text-muted-foreground">
              Good for:{" "}
              {pkg.occasions
                .map((o) => OCCASIONS.find((x) => x.slug === o)?.label)
                .filter(Boolean)
                .join(", ")}
            </p>
          ) : null}

          <h2 className="mt-10 text-2xl font-medium">What is included</h2>
          {inclusions.length ? (
            <ul className="mt-4 grid gap-3 sm:grid-cols-2">
              {inclusions.map((inc) => (
                <li key={inc.text} className="flex gap-3 rounded-lg border bg-card p-4">
                  <Check aria-hidden className="mt-1 size-5 shrink-0 text-accent" />
                  <span>
                    {inc.text} {inc.sample ? <PlaceholderTag>Sample</PlaceholderTag> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-muted-foreground">Ask us what this package includes for your date.</p>
          )}

          <h2 className="mt-10 text-2xl font-medium">Rates</h2>
          {sample ? (
            <p className="mt-3 rounded-md border border-dashed border-[var(--status-pending)] bg-[var(--status-pending-bg)] p-3 text-[var(--status-pending)]">
              These are sample rates. Message us to confirm the current rate for your date.
            </p>
          ) : null}
          <dl className="mt-4 divide-y rounded-lg border bg-card">
            <div className="flex items-baseline justify-between gap-4 p-4">
              <dt>Weekday{pkg.kind === "stay" ? " night" : ""}</dt>
              <dd className="text-xl font-semibold">{peso(pkg.base_rate)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 p-4">
              <dt>
                Weekend{pkg.kind === "stay" ? " night" : ""} <span className="text-sm text-muted-foreground">({weekendNames.join(", ")})</span>
              </dt>
              <dd className="text-xl font-semibold">{peso(pkg.weekend_rate)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 p-4">
              <dt>Time</dt>
              <dd className="text-right font-medium">{timeWindowLabel(pkg)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 p-4">
              <dt>Guests</dt>
              <dd className="text-right font-medium">
                {pkg.included_pax} included, up to {pkg.max_pax}
              </dd>
            </div>
            {pkg.extra_pax_fee > 0 && pkg.max_pax > pkg.included_pax ? (
              <div className="flex items-baseline justify-between gap-4 p-4">
                <dt>Each extra guest</dt>
                <dd className="text-right font-medium">
                  {peso(pkg.extra_pax_fee)}
                  {pkg.kind === "stay" ? " per night" : ""}
                </dd>
              </div>
            ) : null}
          </dl>
          <p className="mt-3 text-muted-foreground">
            A {settings.deposit_percent}% deposit secures your date. You see the exact total before you send a request.
          </p>
        </div>

        <aside id="availability" className="h-fit rounded-lg border bg-card p-5 md:p-6 lg:sticky lg:top-24">
          <h2 className="text-2xl font-medium">Availability</h2>
          <p className="mb-5 mt-1 text-muted-foreground">Tap a free date to start your booking.</p>
          <AvailabilityCalendar
            month={month}
            unavailable={unavailable}
            today={today}
            minMonth={thisMonth}
            monthHref={(m) => `/packages/${pkg.slug}?month=${m}#availability`}
            dayHref={(d) => (pkg.kind === "stay" ? `${bookHref}&check_in=${d}` : `${bookHref}&date=${d}`)}
          />
          <Button asChild variant="accent" size="lg" className="mt-6 w-full">
            <Link href={bookHref}>Check availability</Link>
          </Button>
        </aside>
      </div>
    </div>
  );
}
