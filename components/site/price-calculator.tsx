"use client";

import { useState } from "react";
import { peso } from "@/lib/format";
import { priceFor, type Priced } from "@/lib/pricing";

/** A guest-count stepper that updates the total and the deposit. */
export function PriceCalculator({ pkg, depositPercent }: { pkg: Priced; depositPercent: number }) {
  const [guests, setGuests] = useState(pkg.min_guests);
  const total = priceFor(pkg, guests);
  const deposit = Math.min(total, Math.ceil((total * depositPercent) / 100));
  const step = "flex h-12 w-12 items-center justify-center rounded-full border border-input bg-card text-xl font-semibold disabled:opacity-40";
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <p className="text-sm font-semibold">Price calculator</p>
      <div className="mt-4 flex items-center justify-between gap-3">
        <button type="button" className={step} onClick={() => setGuests((g) => Math.max(pkg.min_guests, g - 1))} disabled={guests <= pkg.min_guests} aria-label="One guest fewer">−</button>
        <p className="text-center" aria-live="polite">
          <span className="tabular display block text-4xl">{guests}</span>
          <span className="text-sm text-muted-foreground">guests</span>
        </p>
        <button type="button" className={step} onClick={() => setGuests((g) => Math.min(pkg.max_guests, g + 1))} disabled={guests >= pkg.max_guests} aria-label="One guest more">+</button>
      </div>
      <dl className="mt-5 space-y-2 border-t border-border pt-4 text-sm" aria-live="polite">
        <div className="flex justify-between gap-3"><dt>Total</dt><dd className="tabular text-lg font-semibold">{peso(total)}</dd></div>
        <div className="flex justify-between gap-3 text-muted-foreground"><dt>{depositPercent}% deposit to reserve</dt><dd className="tabular font-semibold text-foreground">{peso(deposit)}</dd></div>
      </dl>
    </div>
  );
}
