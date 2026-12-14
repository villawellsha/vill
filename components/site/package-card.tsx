import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Clock, Users } from "@/components/icons";
import type { PackageView } from "@/lib/catalog";
import { formatSlotTimes } from "@/lib/dates";
import { guestsLabel } from "@/lib/format";
import { priceLabel } from "@/lib/pricing";

export function PackageCard({ pkg }: { pkg: PackageView }) {
  return (
    <article className="lift zoom group relative flex flex-col overflow-hidden rounded-xl border border-border bg-card">
      <div className="relative aspect-[4/3] overflow-hidden bg-secondary">
        {pkg.image && (
          <Image src={pkg.image} alt={`Placeholder for a photo of ${pkg.name}`} fill sizes="(min-width: 1024px) 360px, (min-width: 640px) 50vw, 100vw" className="object-cover" />
        )}
      </div>
      <div className="flex flex-1 flex-col p-5">
        <h3 className="display text-2xl">
          <Link href={`/packages/${pkg.code}`} className="after:absolute after:inset-0">{pkg.name}</Link>
        </h3>
        <p className="mt-2 text-sm text-muted-foreground">{pkg.summary}</p>
        <ul className="mt-4 space-y-1.5 text-sm">
          <li className="flex items-center gap-2"><Users className="shrink-0 text-primary" width={18} height={18} />{guestsLabel(pkg.min_guests, pkg.max_guests)}</li>
          {pkg.slots.map((slot) => (
            <li key={slot.id} className="flex items-center gap-2">
              <Clock className="shrink-0 text-primary" width={18} height={18} />
              <span>{pkg.slots.length > 1 ? `${slot.label}: ` : ""}{formatSlotTimes(slot.start_time, slot.end_time, slot.ends_next_day)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-auto flex items-end justify-between gap-3 pt-6">
          <p className="tabular text-lg font-semibold">{priceLabel(pkg)}</p>
          <span className="inline-flex items-center gap-1 text-sm font-semibold text-primary">Details <ArrowRight width={16} height={16} /></span>
        </div>
      </div>
    </article>
  );
}
