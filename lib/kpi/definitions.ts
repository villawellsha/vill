import type { Viewer } from "@/lib/auth/access";

/**
 * The 22 KPIs of rule 75, as the code knows them. The words (name, formula)
 * live in the table `kpi_definitions` (supabase/migrations/0027_kpi_core.sql);
 * a test proves this list and that table agree key by key.
 */
export type KpiUnit = "percent" | "days" | "centavos" | "count" | "hours";
export type KpiCategory = "occupancy" | "revenue" | "expenses" | "leads" | "maintenance" | "hr";
/** Rule 81. `money_payroll`: office staff who may also read payroll cost. `payroll`: payroll and the admin. */
export type KpiAudience = "money" | "money_payroll" | "hr" | "payroll";

export type KpiDefinition = {
  key: KpiKey;
  name: string;
  category: KpiCategory;
  unit: KpiUnit;
  /** Which way is good. */
  direction: "up" | "down";
  /** `as_of`: a figure on one day (the end of the period, or today), not a total over it. */
  timing: "period" | "as_of";
  audience: KpiAudience;
};

export const KPI_KEYS = [
  "occupancy_rate",
  "vacant_days",
  "avg_days_to_rent",
  "rent_billed",
  "rent_collected",
  "collection_rate",
  "arrears",
  "deposit_liability",
  "revenue_per_available_unit",
  "expenses_by_category",
  "net_operating_income",
  "inquiry_to_viewing_rate",
  "viewing_to_application_rate",
  "application_to_lease_rate",
  "avg_ticket_resolution_hours",
  "open_blocking_tickets",
  "headcount",
  "attendance_rate",
  "late_rate",
  "leave_days_taken",
  "overtime_hours",
  "payroll_cost_ratio",
] as const;

export type KpiKey = (typeof KPI_KEYS)[number];

const define = (key: KpiKey, name: string, category: KpiCategory, unit: KpiUnit, direction: "up" | "down", timing: "period" | "as_of", audience: KpiAudience): KpiDefinition => ({
  key, name, category, unit, direction, timing, audience,
});

export const KPIS: Record<KpiKey, KpiDefinition> = {
  occupancy_rate: define("occupancy_rate", "Occupancy rate", "occupancy", "percent", "up", "period", "money"),
  vacant_days: define("vacant_days", "Vacant days", "occupancy", "days", "down", "period", "money"),
  avg_days_to_rent: define("avg_days_to_rent", "Average days to rent", "occupancy", "days", "down", "period", "money"),
  rent_billed: define("rent_billed", "Rent billed", "revenue", "centavos", "up", "period", "money"),
  rent_collected: define("rent_collected", "Rent collected", "revenue", "centavos", "up", "period", "money"),
  collection_rate: define("collection_rate", "Collection rate", "revenue", "percent", "up", "period", "money"),
  arrears: define("arrears", "Arrears", "revenue", "centavos", "down", "as_of", "money"),
  deposit_liability: define("deposit_liability", "Deposit liability", "revenue", "centavos", "down", "as_of", "money"),
  revenue_per_available_unit: define("revenue_per_available_unit", "Revenue per available unit", "revenue", "centavos", "up", "period", "money"),
  expenses_by_category: define("expenses_by_category", "Expenses by category", "expenses", "centavos", "down", "period", "money"),
  net_operating_income: define("net_operating_income", "Net operating income", "expenses", "centavos", "up", "period", "money_payroll"),
  inquiry_to_viewing_rate: define("inquiry_to_viewing_rate", "Inquiry to viewing rate", "leads", "percent", "up", "period", "money"),
  viewing_to_application_rate: define("viewing_to_application_rate", "Viewing to application rate", "leads", "percent", "up", "period", "money"),
  application_to_lease_rate: define("application_to_lease_rate", "Application to lease rate", "leads", "percent", "up", "period", "money"),
  avg_ticket_resolution_hours: define("avg_ticket_resolution_hours", "Average ticket resolution time", "maintenance", "hours", "down", "period", "money"),
  open_blocking_tickets: define("open_blocking_tickets", "Open blocking tickets", "maintenance", "count", "down", "as_of", "money"),
  headcount: define("headcount", "Headcount", "hr", "count", "up", "as_of", "hr"),
  attendance_rate: define("attendance_rate", "Attendance rate", "hr", "percent", "up", "period", "hr"),
  late_rate: define("late_rate", "Late rate", "hr", "percent", "down", "period", "hr"),
  leave_days_taken: define("leave_days_taken", "Leave days taken", "hr", "days", "down", "period", "hr"),
  overtime_hours: define("overtime_hours", "Overtime hours", "hr", "hours", "down", "period", "hr"),
  payroll_cost_ratio: define("payroll_cost_ratio", "Payroll cost ratio", "hr", "percent", "down", "period", "payroll"),
};

export function isKpiKey(value: unknown): value is KpiKey {
  return typeof value === "string" && (KPI_KEYS as readonly string[]).includes(value);
}

/**
 * Rule 81, as the screens apply it. The database decides again
 * (rentals.kpi_can_see); this only keeps a page from asking for what it
 * would be refused.
 */
export function canSeeAudience(viewer: Viewer | null, audience: KpiAudience): boolean {
  if (!viewer) return false;
  const admin = viewer.role === "admin";
  const office = admin || viewer.role === "staff";
  const payroll = admin || viewer.hrRole === "payroll";
  switch (audience) {
    case "money":
      return office;
    case "money_payroll":
      return office && payroll;
    case "hr":
      return payroll || viewer.hrRole === "hr";
    case "payroll":
      return payroll;
  }
}

export const canSeeKpi = (viewer: Viewer | null, key: KpiKey) => canSeeAudience(viewer, KPIS[key].audience);

/** The KPIs this person may see, in the order of rule 75. */
export const visibleKpis = (viewer: Viewer | null): KpiKey[] => KPI_KEYS.filter((key) => canSeeKpi(viewer, key));
