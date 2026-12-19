import { PAYMENT_METHOD_LABELS } from "@/lib/billing/constants";
import { isIsoDate } from "@/lib/dates";
import { EXPENSE_CATEGORY_LABELS } from "@/lib/expenses/constants";
import { isUuid } from "@/lib/inventory/ids";
import { LEASE_STATUS_LABELS } from "@/lib/leases/constants";
import { formatTicketNumber } from "@/lib/maintenance/constants";
import type { Database } from "@/lib/supabase/database.types";
import type { ServerSupabase } from "@/lib/supabase/server";
import { toCsv, type CsvColumn, type CsvRow } from "./csv";

/**
 * The reports of SPEC §6.3. Rule 70: each figure comes from exactly one
 * function here, and each of those asks exactly one database function
 * (supabase/migrations/0021_expenses_reports.sql). The screen and the CSV
 * download both call `runReport`; neither works a figure out itself.
 */

export const REPORT_NAMES = ["rent-roll", "collections", "arrears", "deposits", "occupancy", "expenses"] as const;
export type ReportName = (typeof REPORT_NAMES)[number];

export type ReportFilters = { from: string; to: string; propertyId: string | null };
export type ReportRow = CsvRow;
export type ReportColumn = CsvColumn & { total?: boolean };

type Functions = Database["rentals"]["Functions"];
type ReportFunction = "report_rent_roll" | "report_collections_detail" | "report_arrears" | "report_deposit_liability" | "report_occupancy_period" | "report_expenses";
/** The signed-in person's Supabase client: the reports run with their rights. */
export type ReportClient = ServerSupabase;

export type ReportDefinition = {
  name: ReportName;
  title: string;
  lead: string;
  /** True when the report covers a period; false when it shows how things stand today. */
  period: boolean;
  columns: readonly ReportColumn[];
};

const text = (key: string, label: string): ReportColumn => ({ key, label, kind: "text" });
const date = (key: string, label: string): ReportColumn => ({ key, label, kind: "date" });
const money = (key: string, label: string): ReportColumn => ({ key, label, kind: "money", total: true });
const count = (key: string, label: string): ReportColumn => ({ key, label, kind: "number", total: true });

export const REPORTS: Record<ReportName, ReportDefinition> = {
  "rent-roll": {
    name: "rent-roll",
    title: "Rent roll",
    lead: "Every active lease today: its rent, the deposit held and what is due now.",
    period: false,
    columns: [
      text("property", "Property"), text("place", "Unit or bed"), text("tenant", "Tenant"), date("lease_start", "Lease start"), date("lease_end", "Lease end"),
      money("monthly_rent_centavos", "Monthly rent"), { key: "due_day", label: "Due day", kind: "number" },
      money("deposit_held_centavos", "Deposit held"), money("balance_due_centavos", "Due now"),
    ],
  },
  collections: {
    name: "collections",
    title: "Collections",
    lead: "Confirmed payments received in the period. Charges paid out of a security deposit are not counted: that money was collected when the deposit was paid. The total of \"Of which rent\" is the KPI rent collected.",
    period: true,
    columns: [
      date("paid_on", "Paid on"), text("property", "Property"), text("place", "Unit or bed"), text("tenant", "Tenant"), text("method", "Method"), text("reference", "Reference"),
      money("amount_centavos", "Amount"), money("refunded_centavos", "Refunded"), money("net_centavos", "Net"), money("rent_centavos", "Of which rent"),
    ],
  },
  arrears: {
    name: "arrears",
    title: "Arrears aging",
    lead: "What is past its due date today, by how many days.",
    period: false,
    columns: [
      text("property", "Property"), text("place", "Unit or bed"), text("tenant", "Tenant"), text("lease_status", "Lease"), date("oldest_due_date", "Oldest due date"),
      money("days_1_30_centavos", "1 to 30 days"), money("days_31_60_centavos", "31 to 60 days"), money("days_61_90_centavos", "61 to 90 days"),
      money("over_90_centavos", "Over 90 days"), money("total_centavos", "Total past due"),
    ],
  },
  deposits: {
    name: "deposits",
    title: "Deposit liability",
    lead: "Security deposits held today: what was received, deducted and returned on each lease.",
    period: false,
    columns: [
      text("property", "Property"), text("place", "Unit or bed"), text("tenant", "Tenant"), text("lease_status", "Lease"),
      money("received_centavos", "Received"), money("deducted_centavos", "Deducted"), money("refunded_centavos", "Returned"), money("held_centavos", "Held"),
    ],
  },
  occupancy: {
    name: "occupancy",
    title: "Occupancy",
    lead: "The units and beds of each property over the period, from the daily occupancy record, counted in place-days (one place for one day). A place counts when it is on offer (not a draft, not inactive); it is occupied while a lease is active on it.",
    period: true,
    columns: [
      text("property", "Property"), { key: "days_recorded", label: "Days on record", kind: "number" }, count("places", "Place-days on offer"), count("occupied", "Occupied"), count("reserved", "Reserved"),
      count("available", "Available"), count("maintenance", "Maintenance"), count("not_offered", "Not on offer"), { key: "occupancy_percent", label: "Occupied (%)", kind: "number" },
    ],
  },
  expenses: {
    name: "expenses",
    title: "Expenses",
    lead: "Expenses dated in the period. Void expenses are left out.",
    period: true,
    columns: [
      date("expense_date", "Date"), text("property", "Property"), text("category", "Category"), text("description", "Note"), text("ticket", "Ticket"), money("amount_centavos", "Amount"),
    ],
  },
};

export function isReportName(value: unknown): value is ReportName {
  return typeof value === "string" && (REPORT_NAMES as readonly string[]).includes(value);
}

/** The first day of the month of a YYYY-MM-DD date. */
export const monthStart = (day: string) => `${day.slice(0, 8)}01`;

type Query = Record<string, string | string[] | undefined>;
const single = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

/**
 * The period and property asked for in the address. Anything that is not a
 * real date or id falls back: this month so far, all properties.
 */
export function readFilters(query: Query, today: string): ReportFilters {
  const from = single(query.from);
  const to = single(query.to);
  const property = single(query.property);
  const valid = isIsoDate(from) && isIsoDate(to) && from <= to;
  return { from: valid ? from : monthStart(today), to: valid ? to : today, propertyId: isUuid(property) ? property : null };
}

/** The same filters as a query string, for the CSV link. */
export function filterQuery(definition: ReportDefinition, filters: ReportFilters): string {
  const query = new URLSearchParams();
  if (definition.period) {
    query.set("from", filters.from);
    query.set("to", filters.to);
  }
  if (filters.propertyId) query.set("property", filters.propertyId);
  const text = query.toString();
  return text === "" ? "" : `?${text}`;
}

const label = (labels: Record<string, string>, value: unknown) => (typeof value === "string" ? (labels[value] ?? value) : "");

/** The API answers at most this many rows at a time, so a long report is read page by page. */
const PAGE = 1000;
const MAX_PAGES = 100;

async function ask<Name extends ReportFunction>(client: ReportClient, name: Name, args: Functions[Name]["Args"]): Promise<ReportRow[] | null> {
  const rows: ReportRow[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { data, error } = await client.rpc(name, args).range(page * PAGE, (page + 1) * PAGE - 1);
    if (error || !Array.isArray(data)) return null;
    rows.push(...(data as ReportRow[]));
    if (data.length < PAGE) return rows;
  }
  return rows;
}

// One function per report (rule 70). Null means it could not be read.

export const rentRoll = (client: ReportClient, filters: ReportFilters) => ask(client, "report_rent_roll", { p_property_id: filters.propertyId });

export async function collections(client: ReportClient, filters: ReportFilters) {
  const rows = await ask(client, "report_collections_detail", { p_from: filters.from, p_to: filters.to, p_property_id: filters.propertyId });
  return rows?.map((row) => ({ ...row, method: label(PAYMENT_METHOD_LABELS, row.method) })) ?? null;
}

export async function arrearsAging(client: ReportClient, filters: ReportFilters) {
  const rows = await ask(client, "report_arrears", { p_property_id: filters.propertyId });
  return rows?.map((row) => ({ ...row, lease_status: label(LEASE_STATUS_LABELS, row.lease_status) })) ?? null;
}

export async function depositLiability(client: ReportClient, filters: ReportFilters) {
  const rows = await ask(client, "report_deposit_liability", { p_property_id: filters.propertyId });
  return rows?.map((row) => ({ ...row, lease_status: label(LEASE_STATUS_LABELS, row.lease_status) })) ?? null;
}

/** Occupancy over the period, per property: the same place-days the KPI occupancy rate is made of. */
export const occupancyInPeriod = (client: ReportClient, filters: ReportFilters) =>
  ask(client, "report_occupancy_period", { p_from: filters.from, p_to: filters.to, p_property_id: filters.propertyId });

export async function expensesInPeriod(client: ReportClient, filters: ReportFilters) {
  const rows = await ask(client, "report_expenses", { p_from: filters.from, p_to: filters.to, p_property_id: filters.propertyId });
  return (
    rows?.map((row) => ({
      ...row,
      category: label(EXPENSE_CATEGORY_LABELS, row.category),
      ticket: typeof row.ticket_number === "number" ? formatTicketNumber(row.ticket_number) : "",
    })) ?? null
  );
}

const RUNNERS: Record<ReportName, (client: ReportClient, filters: ReportFilters) => Promise<ReportRow[] | null>> = {
  "rent-roll": rentRoll,
  collections,
  arrears: arrearsAging,
  deposits: depositLiability,
  occupancy: occupancyInPeriod,
  expenses: expensesInPeriod,
};

export function runReport(client: ReportClient, name: ReportName, filters: ReportFilters): Promise<ReportRow[] | null> {
  return RUNNERS[name](client, filters);
}

/** The sum of each column that is added up. */
export function reportTotals(definition: ReportDefinition, rows: readonly ReportRow[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const column of definition.columns) {
    if (!column.total) continue;
    totals[column.key] = rows.reduce((sum, row) => sum + (typeof row[column.key] === "number" ? (row[column.key] as number) : 0), 0);
  }
  return totals;
}

export function reportCsv(definition: ReportDefinition, rows: readonly ReportRow[]): string {
  return toCsv(definition.columns, rows);
}

/** "rent-roll-2026-12-19.csv", or with the period for a report that has one. */
export function reportFileName(definition: ReportDefinition, filters: ReportFilters, today: string): string {
  return definition.period ? `${definition.name}-${filters.from}-to-${filters.to}.csv` : `${definition.name}-${today}.csv`;
}
