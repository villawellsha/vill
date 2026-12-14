import Link from "next/link";
import { Img } from "@/components/site/img";
import { Illustrative, PlaceholderTag } from "@/components/site/section";
import { peso } from "@/lib/pricing";
import { fmtTime } from "@/lib/time";
import type { Package } from "@/lib/types";

export function timeWindowLabel(pkg: Package): string {
  return pkg.kind === "stay"
    ? `Check-in ${fmtTime(pkg.start_time)} · check-out ${fmtTime(pkg.end_time)}`
    : `${fmtTime(pkg.start_time)} – ${fmtTime(pkg.end_time)}${pkg.end_day_offset > 0 ? " (next day)" : ""}`;
}

export function PackageCard({ pkg, sampleRates, priority }: { pkg: Package; sampleRates: boolean; priority?: boolean }) {
  const from = Math.min(pkg.base_rate, pkg.weekend_rate);
  return (
    <article className="group flex flex-col overflow-hidden rounded-lg border bg-card transition-shadow hover:shadow-lg">
      <div className="relative aspect-[3/2] overflow-hidden bg-muted">
        <Img
          src={pkg.photos[0] ?? "/images/stock/hero.jpg"}
          alt={(pkg.photos[0] ?? "/images/stock/").startsWith("/images/stock/") ? `Illustrative photo for ${pkg.name}` : `${pkg.name} at Villa Wellsha`}
          fill
          sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
          priority={priority}
          className="object-cover transition-transform duration-500 group-hover:scale-[1.03]"
        />
        {(pkg.photos[0] ?? "/images/stock/").startsWith("/images/stock/") ? <Illustrative /> : null}
      </div>
      <div className="flex flex-1 flex-col p-5">
        <p className="text-sm font-semibold uppercase tracking-[0.12em] text-accent">{pkg.kind === "stay" ? "Stay" : "Event"}</p>
        <h3 className="mt-1 text-2xl font-medium">
          <Link href={`/packages/${pkg.slug}`} className="after:absolute after:inset-0 relative">
            {pkg.name}
          </Link>
        </h3>
        <p className="mt-2 text-muted-foreground">{pkg.tagline}</p>
        <dl className="mt-4 space-y-1 text-[0.95rem]">
          <div className="flex gap-2">
            <dt className="text-muted-foreground">Time</dt>
            <dd>{timeWindowLabel(pkg)}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">Guests</dt>
            <dd>
              {pkg.included_pax} included, up to {pkg.max_pax}
            </dd>
          </div>
        </dl>
        <div className="mt-auto flex items-end justify-between gap-3 pt-5">
          <p>
            <span className="text-sm text-muted-foreground">From </span>
            <span className="text-2xl font-semibold">{peso(from)}</span>
            <span className="text-sm text-muted-foreground">{pkg.kind === "stay" ? " / night" : ""}</span>
          </p>
          {sampleRates ? <PlaceholderTag>Sample rate</PlaceholderTag> : null}
        </div>
      </div>
    </article>
  );
}
