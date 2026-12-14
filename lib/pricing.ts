import { addDays, weekday } from "@/lib/time";
import type { Package } from "@/lib/types";

// The pricing engine. Pure functions, whole pesos.

type PricedPackage = Pick<Package, "kind" | "included_pax" | "extra_pax_fee" | "base_rate" | "weekend_rate">;

export interface PricingOptions {
  /** 0 = Sunday … 6 = Saturday */
  weekendDays: number[];
  depositPercent: number;
}

export interface Quote {
  units: number;
  /** One entry per charged day: the event date, or each night of a stay. */
  days: { date: string; rate: number; weekend: boolean }[];
  subtotal: number;
  extra_pax: number;
  extra_pax_total: number;
  total: number;
  deposit_due: number;
}

export function rateForDate(pkg: Pick<Package, "base_rate" | "weekend_rate">, date: string, weekendDays: number[]): number {
  return weekendDays.includes(weekday(date)) ? pkg.weekend_rate : pkg.base_rate;
}

export function depositFor(total: number, depositPercent: number): number {
  return Math.round((total * depositPercent) / 100);
}

/**
 * Price a booking. `startDate` is the event date or the check-in date;
 * `units` is 1 for an event or the number of nights for a stay.
 */
export function quote(pkg: PricedPackage, startDate: string, units: number, pax: number, opts: PricingOptions): Quote {
  const count = pkg.kind === "stay" ? units : 1;
  const days = Array.from({ length: count }, (_, i) => {
    const date = addDays(startDate, i);
    return { date, rate: rateForDate(pkg, date, opts.weekendDays), weekend: opts.weekendDays.includes(weekday(date)) };
  });
  const subtotal = days.reduce((sum, d) => sum + d.rate, 0);
  const extra_pax = Math.max(0, pax - pkg.included_pax);
  const extra_pax_total = extra_pax * pkg.extra_pax_fee * count;
  const total = subtotal + extra_pax_total;
  return { units: count, days, subtotal, extra_pax, extra_pax_total, total, deposit_due: depositFor(total, opts.depositPercent) };
}

export function peso(amount: number): string {
  return `₱${Math.round(amount).toLocaleString("en-PH")}`;
}
