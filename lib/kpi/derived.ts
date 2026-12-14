import type { Value } from "./types";

// The derived metrics are a fixed list in code. They are calculated on read and
// never stored. If any input is missing, or the divisor is zero, the result is
// missing: never zero, never an error. Pure; safe on the client.

const ratio = (top: Value, bottom: Value): Value => (top === null || bottom === null || bottom === 0 ? null : top / bottom);

/** (revenue − direct costs) ÷ revenue × 100 */
export function grossMarginPct(revenue: Value, directCosts: Value): Value {
  if (revenue === null || directCosts === null) return null;
  const r = ratio(revenue - directCosts, revenue);
  return r === null ? null : r * 100;
}

/** confirmed ÷ enquiries × 100 */
export function conversionPct(confirmed: Value, enquiries: Value): Value {
  const r = ratio(confirmed, enquiries);
  return r === null ? null : r * 100;
}

/** revenue ÷ bookings held */
export function avgBookingValue(revenue: Value, bookingsHeld: Value): Value {
  return ratio(revenue, bookingsHeld);
}

export type DerivedDef = {
  /** Keys of the entered metrics it needs. */
  inputs: readonly string[];
  /** The input it divides by. */
  divisor: string;
  formula: string;
  compute: (input: (key: string) => Value) => Value;
};

export const DERIVED: Record<string, DerivedDef> = {
  gross_margin_pct: {
    inputs: ["revenue", "direct_costs"],
    divisor: "revenue",
    formula: "(Booking revenue − Direct costs) ÷ Booking revenue × 100",
    compute: (v) => grossMarginPct(v("revenue"), v("direct_costs")),
  },
  conversion_pct: {
    inputs: ["confirmed", "enquiries"],
    divisor: "enquiries",
    formula: "Confirmed ÷ New enquiries × 100",
    compute: (v) => conversionPct(v("confirmed"), v("enquiries")),
  },
  avg_booking_value: {
    inputs: ["revenue", "bookings_held"],
    divisor: "bookings_held",
    formula: "Booking revenue ÷ Bookings held",
    compute: (v) => avgBookingValue(v("revenue"), v("bookings_held")),
  },
};

/** A derived metric's value from its inputs; missing for an unknown key. */
export function derive(key: string, input: (key: string) => Value): Value {
  const def = DERIVED[key];
  if (!def) return null;
  const value = def.compute(input);
  return value !== null && Number.isFinite(value) ? value : null;
}
