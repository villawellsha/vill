import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } from "@/lib/expenses/constants";
import { formatManilaDay } from "@/lib/dates";
import { formatPesos } from "@/lib/money";
import type { KpiKey } from "./definitions";
import type { KpiDetail } from "./kpis";

/**
 * The small print under a figure: what it was made of. It only writes out
 * what the KPI function answered (rule 70); nothing is worked out here.
 */
export type DetailLine = { label: string; value: string };

const number = (detail: KpiDetail, key: string): number | null => {
  const value = detail[key];
  const parsed = typeof value === "number" ? value : typeof value === "string" && value !== "" ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
};
const count = (detail: KpiDetail, key: string) => (number(detail, key) ?? 0).toLocaleString("en");
const pesos = (detail: KpiDetail, key: string) => formatPesos(Math.round(number(detail, key) ?? 0));

export function detailLines(key: KpiKey, detail: KpiDetail): DetailLine[] {
  switch (key) {
    case "occupancy_rate":
      return [
        { label: "Occupied place-days", value: count(detail, "occupied_days") },
        { label: "Place-days on offer", value: count(detail, "offered_days") },
        { label: "Days on record", value: count(detail, "days_recorded") },
      ];
    case "vacant_days":
      return [{ label: "Place-days on offer", value: count(detail, "offered_days") }];
    case "avg_days_to_rent":
      return [{ label: "Leases activated", value: count(detail, "leases") }];
    case "rent_billed":
      return [{ label: "Rent charges", value: count(detail, "charges") }];
    case "rent_collected":
      return [{ label: "Payments", value: count(detail, "payments") }];
    case "collection_rate":
      return [
        { label: "Rent collected", value: pesos(detail, "rent_collected") },
        { label: "Rent billed", value: pesos(detail, "rent_billed") },
      ];
    case "arrears":
      return [
        { label: "1 to 30 days", value: pesos(detail, "days_1_30") },
        { label: "31 to 60 days", value: pesos(detail, "days_31_60") },
        { label: "61 to 90 days", value: pesos(detail, "days_61_90") },
        { label: "Over 90 days", value: pesos(detail, "over_90") },
        ...asOf(detail),
      ];
    case "deposit_liability":
    case "open_blocking_tickets":
    case "headcount":
      return asOf(detail);
    case "revenue_per_available_unit":
      return [
        { label: "Rent collected", value: pesos(detail, "rent_collected") },
        { label: "Place-days on offer", value: count(detail, "offered_days") },
      ];
    case "expenses_by_category": {
      const by = (detail.by_category && typeof detail.by_category === "object" ? detail.by_category : {}) as KpiDetail;
      const lines = EXPENSE_CATEGORIES.filter((category) => number(by, category) !== null).map((category) => ({ label: EXPENSE_CATEGORY_LABELS[category], value: pesos(by, category) }));
      return detail.payroll_included === true ? lines : [...lines, { label: "Payroll", value: "Not shown for your role" }];
    }
    case "net_operating_income":
      return [
        { label: "Rent collected", value: pesos(detail, "rent_collected") },
        { label: "Expenses", value: pesos(detail, "expenses") },
      ];
    case "inquiry_to_viewing_rate":
      return [
        { label: "Inquiries", value: count(detail, "inquiries") },
        { label: "With a viewing", value: count(detail, "with_viewing") },
      ];
    case "viewing_to_application_rate":
      return [
        { label: "With a viewing", value: count(detail, "with_viewing") },
        { label: "Applied", value: count(detail, "with_application") },
      ];
    case "application_to_lease_rate":
      return [
        { label: "Applications", value: count(detail, "applications") },
        { label: "Became a lease", value: count(detail, "with_lease") },
      ];
    case "avg_ticket_resolution_hours":
      return [{ label: "Tickets resolved", value: count(detail, "tickets") }];
    case "attendance_rate":
      return [
        { label: "Days attended", value: count(detail, "attended_days") },
        { label: "Days scheduled", value: count(detail, "scheduled_days") },
      ];
    case "late_rate":
      return [
        { label: "Days late", value: count(detail, "late_days") },
        { label: "Days attended", value: count(detail, "attended_days") },
      ];
    case "leave_days_taken":
      return [{ label: "Leave requests", value: count(detail, "requests") }];
    case "overtime_hours":
    case "payroll_cost_ratio":
      return [];
  }
}

function asOf(detail: KpiDetail): DetailLine[] {
  return typeof detail.as_of === "string" ? [{ label: "As of", value: formatManilaDay(detail.as_of) }] : [];
}

/** The bars of a chart: each value as a share of the largest one, so the longest bar is full width. */
export function barWidths(values: readonly (number | null)[]): number[] {
  const largest = Math.max(0, ...values.map((value) => Math.abs(value ?? 0)));
  return values.map((value) => (value === null || largest === 0 ? 0 : Math.round((Math.abs(value) / largest) * 100)));
}
