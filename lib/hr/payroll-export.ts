import { toCsv, type CsvColumn, type CsvRow } from "@/lib/kpi/csv";
import type { PayrollAdjustmentNote, PayrollExportRow } from "@/lib/supabase/database.types";
import { PAY_TYPE_LABELS } from "./constants";

/**
 * The payroll-ready export (rule 68) as a CSV file. Pure, so it is tested
 * without a database. One line per employee. It holds the inputs payroll
 * needs and the pay rate in force, and no computed pay: SPEC §2, this system
 * does not compute pay, tax or government contributions.
 */

export const ADJUSTMENT_ITEMS: Record<string, string> = {
  days_worked: "Days worked",
  regular_minutes: "Regular minutes",
  late_minutes: "Late minutes",
  undertime_minutes: "Undertime minutes",
  absences: "Absences",
  overtime_ordinary_minutes: "Overtime minutes, ordinary day",
  overtime_rest_day_minutes: "Overtime minutes, rest day",
  overtime_regular_holiday_minutes: "Overtime minutes, regular holiday",
  overtime_special_holiday_minutes: "Overtime minutes, special day",
  paid_leave_days: "Paid leave days",
  unpaid_leave_days: "Unpaid leave days",
  regular_holiday_minutes: "Regular holiday minutes",
  special_holiday_minutes: "Special day minutes",
};

export const PAYROLL_COLUMNS: readonly CsvColumn[] = [
  { key: "employee_no", label: "Employee number", kind: "text" },
  { key: "full_name", label: "Name", kind: "text" },
  { key: "start_date", label: "Period start", kind: "date" },
  { key: "end_date", label: "Period end", kind: "date" },
  { key: "days_worked", label: "Days worked", kind: "number" },
  { key: "hours_worked", label: "Hours worked", kind: "text" },
  { key: "regular_minutes", label: "Regular minutes", kind: "number" },
  { key: "late_minutes", label: "Late minutes", kind: "number" },
  { key: "undertime_minutes", label: "Undertime minutes", kind: "number" },
  { key: "absences", label: "Absences", kind: "number" },
  { key: "overtime_ordinary_minutes", label: "Overtime minutes, ordinary day", kind: "number" },
  { key: "overtime_rest_day_minutes", label: "Overtime minutes, rest day", kind: "number" },
  { key: "overtime_regular_holiday_minutes", label: "Overtime minutes, regular holiday", kind: "number" },
  { key: "overtime_special_holiday_minutes", label: "Overtime minutes, special day", kind: "number" },
  { key: "paid_leave_days", label: "Paid leave days", kind: "number" },
  { key: "unpaid_leave_days", label: "Unpaid leave days", kind: "number" },
  { key: "regular_holiday_minutes", label: "Regular holiday minutes", kind: "number" },
  { key: "special_holiday_minutes", label: "Special day minutes", kind: "number" },
  { key: "pay_type", label: "Pay type", kind: "text" },
  { key: "rate_centavos", label: "Rate (pesos)", kind: "money" },
  { key: "compensation_effective_date", label: "Rate in force since", kind: "date" },
  { key: "adjustments", label: "Adjustments for earlier periods", kind: "text" },
];

/** 463 → "7.72". Whole minutes as hours to two places, by integer maths. */
export function minutesAsHours(minutes: number): string {
  const hundredths = Math.round((Math.abs(minutes) * 100) / 60);
  return `${minutes < 0 ? "-" : ""}${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, "0")}`;
}

export function adjustmentText(adjustment: PayrollAdjustmentNote): string {
  const sign = adjustment.amount > 0 ? "+" : "";
  return `${ADJUSTMENT_ITEMS[adjustment.item] ?? adjustment.item} ${sign}${adjustment.amount} for ${adjustment.for_date}: ${adjustment.note}`;
}

export function payrollCsv(rows: readonly PayrollExportRow[]): string {
  const lines: CsvRow[] = rows.map((row) => ({
    ...row,
    hours_worked: minutesAsHours(row.regular_minutes),
    pay_type: row.pay_type ? PAY_TYPE_LABELS[row.pay_type] : "",
    rate_centavos: row.rate_centavos === null ? null : Number(row.rate_centavos),
    adjustments: (row.adjustments ?? []).map(adjustmentText).join(" | "),
  }));
  return toCsv(PAYROLL_COLUMNS, lines);
}

export function payrollFileName(start: string, end: string): string {
  return `payroll-inputs-${start}-to-${end}.csv`;
}
