import type { Sql } from "@/lib/db/sql";
import type { ServerSupabase } from "@/lib/supabase/server";
import { isKpiKey, type KpiKey } from "./definitions";

/**
 * Rule 70: each KPI is computed by exactly one function here, and each of
 * those asks exactly one database function (rentals.kpi_<key>, in
 * supabase/migrations/0027_kpi_core.sql). Every screen, report, alert and
 * email calls these; no page works a figure out itself.
 *
 * Two ways in, the same figures:
 *   * a signed-in person's Supabase client: rentals.kpi_values() checks the
 *     role (rule 81) and refuses a KPI that is not for it;
 *   * the privileged connection of the scheduled route: rentals.kpi_compute().
 */
export type KpiSource = { kind: "person"; client: ServerSupabase } | { kind: "system"; sql: Sql };
export type KpiFilter = { from: string; to: string; propertyId?: string | null };
export type KpiRequest = { key: KpiKey; from: string; to: string };
export type KpiDetail = Record<string, unknown>;
export type KpiValue = { key: KpiKey; from: string; to: string; value: number | null; detail: KpiDetail; target: number | null };

export const asPerson = (client: ServerSupabase): KpiSource => ({ kind: "person", client });
export const asSystem = (sql: Sql): KpiSource => ({ kind: "system", sql });

const numberOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
};

function read(item: unknown, request: KpiRequest): KpiValue {
  const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
  const detail = row.detail && typeof row.detail === "object" ? (row.detail as KpiDetail) : {};
  return { key: request.key, from: request.from, to: request.to, value: numberOrNull(row.value), detail, target: numberOrNull(row.target) };
}

/**
 * Many figures in one round trip, in the order asked. Null when they could
 * not be read (a refusal included): the caller says so, it never shows a
 * guess. The system source includes payroll cost: its figures go to admins.
 */
export async function kpiBatch(source: KpiSource, requests: readonly KpiRequest[], propertyId: string | null = null): Promise<KpiValue[] | null> {
  if (requests.length === 0) return [];
  if (requests.some((request) => !isKpiKey(request.key))) return null;
  if (source.kind === "person") {
    const { data, error } = await source.client.rpc("kpi_values", { p_requests: requests.map(({ key, from, to }) => ({ key, from, to })), p_property_id: propertyId });
    if (error || !Array.isArray(data) || data.length !== requests.length) return null;
    return data.map((item, index) => read(item, requests[index]));
  }
  const values: KpiValue[] = [];
  for (const request of requests) {
    const [row] = await source.sql.query<{ answer: unknown; target: unknown }>(
      "select rentals.kpi_compute($1, $2::date, $3::date, $4::uuid, true) as answer, rentals.kpi_target_for($1, $4::uuid, $3::date) as target",
      [request.key, request.from, request.to, propertyId],
    );
    const answer = typeof row?.answer === "string" ? JSON.parse(row.answer) : row?.answer;
    values.push(read({ ...(answer as object), target: row?.target }, request));
  }
  return values;
}

async function one(source: KpiSource, key: KpiKey, filter: KpiFilter): Promise<KpiValue | null> {
  const values = await kpiBatch(source, [{ key, from: filter.from, to: filter.to }], filter.propertyId ?? null);
  return values?.[0] ?? null;
}

type KpiFunction = (source: KpiSource, filter: KpiFilter) => Promise<KpiValue | null>;
const kpi = (key: KpiKey): KpiFunction => (source, filter) => one(source, key, filter);

// One function per KPI (rules 70 and 75).
export const occupancyRate = kpi("occupancy_rate");
export const vacantDays = kpi("vacant_days");
export const averageDaysToRent = kpi("avg_days_to_rent");
export const rentBilled = kpi("rent_billed");
export const rentCollected = kpi("rent_collected");
export const collectionRate = kpi("collection_rate");
export const arrears = kpi("arrears");
export const depositLiability = kpi("deposit_liability");
export const revenuePerAvailableUnit = kpi("revenue_per_available_unit");
export const expensesByCategory = kpi("expenses_by_category");
export const netOperatingIncome = kpi("net_operating_income");
export const inquiryToViewingRate = kpi("inquiry_to_viewing_rate");
export const viewingToApplicationRate = kpi("viewing_to_application_rate");
export const applicationToLeaseRate = kpi("application_to_lease_rate");
export const averageTicketResolutionHours = kpi("avg_ticket_resolution_hours");
export const openBlockingTickets = kpi("open_blocking_tickets");
export const headcount = kpi("headcount");
export const attendanceRate = kpi("attendance_rate");
export const lateRate = kpi("late_rate");
export const leaveDaysTaken = kpi("leave_days_taken");
export const overtimeHours = kpi("overtime_hours");
export const payrollCostRatio = kpi("payroll_cost_ratio");

/** The same functions by key, for pages that show a list of KPIs. */
export const KPI_FUNCTIONS: Record<KpiKey, KpiFunction> = {
  occupancy_rate: occupancyRate,
  vacant_days: vacantDays,
  avg_days_to_rent: averageDaysToRent,
  rent_billed: rentBilled,
  rent_collected: rentCollected,
  collection_rate: collectionRate,
  arrears,
  deposit_liability: depositLiability,
  revenue_per_available_unit: revenuePerAvailableUnit,
  expenses_by_category: expensesByCategory,
  net_operating_income: netOperatingIncome,
  inquiry_to_viewing_rate: inquiryToViewingRate,
  viewing_to_application_rate: viewingToApplicationRate,
  application_to_lease_rate: applicationToLeaseRate,
  avg_ticket_resolution_hours: averageTicketResolutionHours,
  open_blocking_tickets: openBlockingTickets,
  headcount,
  attendance_rate: attendanceRate,
  late_rate: lateRate,
  leave_days_taken: leaveDaysTaken,
  overtime_hours: overtimeHours,
  payroll_cost_ratio: payrollCostRatio,
};
