import type { ExpenseCategory } from "@/lib/supabase/database.types";

/** Rule 73. The list matches supabase/migrations/0021_expenses_reports.sql. */
export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = ["repairs", "utilities", "payroll", "taxes", "insurance", "supplies", "other"];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  repairs: "Repairs",
  utilities: "Utilities",
  payroll: "Payroll",
  taxes: "Taxes",
  insurance: "Insurance",
  supplies: "Supplies",
  other: "Other",
};

/**
 * Payroll cost is HR data: only the admin and the payroll officer record and
 * read it. The database refuses everyone else; this only decides what the
 * screen offers.
 */
export function categoriesFor(viewer: { role: string; hrRole: string }): readonly ExpenseCategory[] {
  const payroll = viewer.role === "admin" || viewer.hrRole === "payroll";
  return EXPENSE_CATEGORIES.filter((category) => category !== "payroll" || payroll);
}
