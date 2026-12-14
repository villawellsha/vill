// Section 4.2. Pure functions: used by the server for the real totals and by
// the booking form to show the same numbers before the guest submits.
import { daysBetween } from "./dates";
import { RuleError } from "./errors";
import type { Package, Settings } from "./types";

export type Priced = Pick<Package, "name" | "pricing" | "price" | "base_guests" | "extra_guest_fee" | "min_guests" | "max_guests">;
export type Terms = Pick<Settings, "depositPercent" | "fullPaymentDays">;

/** The package total for a guest count. Throws when the count is outside the package's limits. */
export function priceFor(pkg: Priced, guests: number): number {
  if (!Number.isInteger(guests)) throw new RuleError("The number of guests must be a whole number.");
  if (guests < pkg.min_guests || guests > pkg.max_guests) {
    throw new RuleError(`${pkg.name} is for ${pkg.min_guests} to ${pkg.max_guests} guests.`);
  }
  if (pkg.pricing === "flat") return pkg.price;
  if (pkg.pricing === "per_guest") return pkg.price * guests;
  const extra = (pkg.extra_guest_fee ?? 0) * (guests - (pkg.base_guests ?? guests));
  return Math.max(pkg.price, pkg.price + extra);
}

/** What must be paid to reserve: the deposit, or everything when the date is close. */
export function depositFor(total: number, terms: Terms, eventDate: string, today: string): { due: number; full: boolean } {
  if (daysBetween(today, eventDate) <= terms.fullPaymentDays) return { due: total, full: true };
  const due = Math.min(total, Math.ceil((total * terms.depositPercent) / 100));
  return { due, full: due >= total };
}

export type Quote = { total: number; depositDue: number; fullPayment: boolean; balanceLater: number };

export function quote(pkg: Priced, guests: number, terms: Terms, eventDate: string, today: string): Quote {
  const total = priceFor(pkg, guests);
  const deposit = depositFor(total, terms, eventDate, today);
  return { total, depositDue: deposit.due, fullPayment: deposit.full, balanceLater: total - deposit.due };
}

/** "₱720 per guest", "₱10,000", "₱1,500 for 2 guests". */
export function priceLabel(pkg: Pick<Package, "pricing" | "price" | "base_guests" | "extra_guest_fee">): string {
  const p = `₱${pkg.price.toLocaleString("en-US")}`;
  if (pkg.pricing === "per_guest") return `${p} per guest`;
  if (pkg.pricing === "base_plus_extra") return `${p} for ${pkg.base_guests ?? 0} guests`;
  return p;
}
