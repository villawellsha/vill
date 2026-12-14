import type { Aggregation, Category, Direction, Kind, Placement, Unit } from "./kpi/types";

// The metric definitions every database starts with (spec section 8).
// All targets are invented placeholders for the owner to replace.
export type MetricDef = {
  key: string;
  name: string;
  help: string | null;
  unit: Unit;
  direction: Direction;
  category: Category;
  kind: Kind;
  aggregation: Aggregation;
  placement: Placement;
  target: number | null;
  alarm_weeks: number | null;
  system: boolean;
};

const def = (
  key: string,
  name: string,
  help: string | null,
  unit: Unit,
  direction: Direction,
  category: Category,
  aggregation: Aggregation | "derived",
  placement: Placement,
  target: number | null,
  alarm_weeks: number | null,
): MetricDef => ({
  key,
  name,
  help,
  unit,
  direction,
  category,
  kind: aggregation === "derived" ? "derived" : "entered",
  // Derived metrics store "average", which is then ignored: they are recalculated from monthly sums.
  aggregation: aggregation === "derived" ? "average" : aggregation,
  placement,
  target,
  alarm_weeks,
  system: SYSTEM_KEYS.includes(key),
});

/** These feed the derived metrics, so they cannot be archived. */
export const SYSTEM_KEYS = ["revenue", "direct_costs", "enquiries", "confirmed", "bookings_held"];

export const METRIC_DEFS: MetricDef[] = [
  def("revenue", "Booking revenue", "Package price of every event and stay held this week", "peso", "up", "revenue", "sum", "scorecard", 60000, 3),
  def("cash_collected", "Cash collected", "Deposits and balances received this week, not damage deposits", "peso", "up", "revenue", "sum", "scorecard", 55000, 3),
  def("direct_costs", "Direct costs", "Laundry, cleaning, supplies and event helpers for this week's bookings", "peso", "down", "cost", "sum", "none", null, null),
  def("opex_payroll", "Staff pay", "Regular staff wages", "peso", "down", "cost", "sum", "none", 12000, 4),
  def("opex_utilities", "Utilities", "Electricity, water, internet, pool upkeep", "peso", "down", "cost", "sum", "none", 8000, null),
  def("opex_marketing", "Marketing", "Ads and promotions", "peso", "down", "cost", "sum", "none", 3000, null),
  def("opex_other", "Other expenses", "Repairs and everything else", "peso", "down", "cost", "sum", "none", null, null),
  def("enquiries", "New enquiries", "New messages and calls asking about a date", "count", "up", "pipeline", "sum", "scorecard", 40, 3),
  def("reservations", "Reservations", "Bookings submitted with a payment reference", "count", "up", "pipeline", "sum", "none", null, null),
  def("confirmed", "Confirmed", "Bookings whose deposit was verified", "count", "up", "pipeline", "sum", "none", null, null),
  def("bookings_held", "Bookings held", "Events and stays that took place", "count", "up", "ops", "sum", "ops", 8, null),
  def("weekend_slots_pct", "Weekend slots booked", "Share of Friday-to-Sunday slots that were booked", "percent", "up", "ops", "average", "ops", 70, 2),
  def("cancellations", "Cancellations", "Bookings cancelled this week", "count", "down", "ops", "sum", "ops", 1, 3),
  def("overdue_balances", "Overdue balances", "Bookings that reached 24 hours before start with balance unpaid", "count", "down", "ops", "sum", "ops", 0, null),
  def("gross_margin_pct", "Gross margin", null, "percent", "up", "revenue", "derived", "scorecard", 65, 3),
  def("conversion_pct", "Conversion", null, "percent", "up", "pipeline", "derived", "scorecard", 20, 4),
  def("avg_booking_value", "Average booking value", null, "peso", "up", "revenue", "derived", "ops", 7000, null),
];

/**
 * Scorecard order follows the spec: Booking revenue, Gross margin %, Cash
 * collected, New enquiries, Conversion %. Everything else keeps table order.
 */
const SCORECARD_ORDER = ["revenue", "gross_margin_pct", "cash_collected", "enquiries", "conversion_pct"];
export function defaultSort(key: string, index: number): number {
  const place = SCORECARD_ORDER.indexOf(key);
  return place >= 0 ? (place + 1) * 10 : 100 + index * 10;
}
