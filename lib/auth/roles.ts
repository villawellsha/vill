/** SPEC §4. One role per person, plus an independent hr_role. */
export const ROLES = ["tenant", "employee", "caretaker", "staff", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const HR_ROLES = ["none", "supervisor", "hr", "payroll"] as const;
export type HrRole = (typeof HR_ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  tenant: "Tenant",
  employee: "Employee",
  caretaker: "Caretaker",
  staff: "Staff",
  admin: "Admin",
};

export const HR_ROLE_LABELS: Record<HrRole, string> = {
  none: "None",
  supervisor: "Supervisor",
  hr: "HR",
  payroll: "Payroll",
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export function isHrRole(value: unknown): value is HrRole {
  return typeof value === "string" && (HR_ROLES as readonly string[]).includes(value);
}
