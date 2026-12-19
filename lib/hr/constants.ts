import type { EmployeeDocumentKind, EmployeePrivate, PayType } from "@/lib/supabase/database.types";

/** Build step 18. The lists match supabase/migrations/0023_hr_records.sql. */

export const PAY_TYPES: readonly PayType[] = ["monthly", "daily", "hourly"];
export const PAY_TYPE_LABELS: Record<PayType, string> = { monthly: "Per month", daily: "Per day", hourly: "Per hour" };

export const DOCUMENT_KINDS: readonly EmployeeDocumentKind[] = ["contract", "id", "certificate", "memo", "other"];
export const DOCUMENT_KIND_LABELS: Record<EmployeeDocumentKind, string> = {
  contract: "Contract",
  id: "ID",
  certificate: "Certificate",
  memo: "Memo",
  other: "Other",
};

export type PrivateField = Exclude<keyof EmployeePrivate, "employee_id" | "updated_at">;

/** Rule 55: the private details, in the order the screen shows them. `max` matches the table. */
export const PRIVATE_FIELDS: readonly { name: PrivateField; label: string; max: number; kind: "date" | "text" | "tel" | "email"; wide?: boolean }[] = [
  { name: "birth_date", label: "Birth date", max: 10, kind: "date" },
  { name: "mobile", label: "Personal mobile number", max: 40, kind: "tel" },
  { name: "personal_email", label: "Personal email", max: 320, kind: "email" },
  { name: "home_address", label: "Home address", max: 500, kind: "text", wide: true },
  { name: "emergency_contact", label: "Emergency contact", max: 300, kind: "text", wide: true },
  { name: "sss_no", label: "SSS number", max: 40, kind: "text" },
  { name: "philhealth_no", label: "PhilHealth number", max: 40, kind: "text" },
  { name: "pagibig_no", label: "Pag-IBIG number", max: 40, kind: "text" },
  { name: "tin", label: "TIN", max: 40, kind: "text" },
  { name: "bank_name", label: "Bank", max: 120, kind: "text" },
  { name: "bank_account_name", label: "Bank account name", max: 200, kind: "text" },
  { name: "bank_account_no", label: "Bank account number", max: 60, kind: "text" },
];

/** Object names in the HR bucket: "<employee id>/<new random id>.<ext>". */
const HR_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$/;

export function isHrFilePath(path: unknown, employeeId: string): path is string {
  return typeof path === "string" && HR_FILE.test(path) && path.startsWith(`${employeeId}/`);
}

export const PERIOD_STATUS = { open: "Open", review: "In review", locked: "Locked" } as const;
