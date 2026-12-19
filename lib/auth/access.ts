import type { HrRole, Role } from "./roles";

/**
 * Which role may open which area (SPEC §4, §6). Pure, so it is tested without
 * a browser, and used in three places: the proxy, the area layouts, and the
 * navigation. Screens only hide things; the database policies are what refuse.
 */
export type Viewer = { role: Role; hrRole: HrRole };

export type AccessDecision = "allow" | "sign-in" | "forbidden";

type Rule = { prefix: string; allows: (viewer: Viewer) => boolean };

const anyone = () => true;
const backOffice = (viewer: Viewer) => ["caretaker", "staff", "admin"].includes(viewer.role);
const office = (viewer: Viewer) => viewer.role === "staff" || viewer.role === "admin";
const adminOnly = (viewer: Viewer) => viewer.role === "admin";
// Admin implies every hr_role. An hr_role is independent of role, so a
// supervisor whose role is `employee` can still open /admin/hr.
const hrOffice = (viewer: Viewer) => viewer.role === "admin" || viewer.hrRole !== "none";
const employees = (viewer: Viewer) => viewer.role !== "tenant";
// Rule 81: HR KPIs are for hr, payroll and the admin; money KPIs for office staff and the admin.
const hrKpi = (viewer: Viewer) => viewer.role === "admin" || viewer.hrRole === "hr" || viewer.hrRole === "payroll";
const anyKpi = (viewer: Viewer) => office(viewer) || hrKpi(viewer);

/** Most specific prefix first. */
const RULES: Rule[] = [
  { prefix: "/admin/hr", allows: hrOffice },
  { prefix: "/admin/users", allows: adminOnly },
  { prefix: "/admin/settings", allows: adminOnly },
  // Owner details are for office staff; a caretaker sees the rest of Inventory for their properties.
  { prefix: "/admin/inventory/owners", allows: office },
  // Leads hold people's contact details: office staff only (SPEC §6.3).
  { prefix: "/admin/leads", allows: office },
  // Applications carry IDs: office staff only (SPEC §4).
  { prefix: "/admin/bookings", allows: office },
  // Leases and charges are money screens: office staff only (SPEC §4).
  { prefix: "/admin/leases", allows: office },
  // Payments, receipts and the ledger: office staff only (SPEC §4).
  { prefix: "/admin/finance", allows: office },
  // Reports are money screens: office staff only (SPEC §4, §6.3).
  { prefix: "/admin/reports", allows: office },
  // KPI dashboards (rule 81). Targets, settings and chart notes are the admin's (SPEC §4).
  { prefix: "/admin/kpi/targets", allows: adminOnly },
  { prefix: "/admin/kpi/settings", allows: adminOnly },
  { prefix: "/admin/kpi/hr", allows: hrKpi },
  { prefix: "/admin/kpi/definitions", allows: anyKpi },
  { prefix: "/admin/kpi/alerts", allows: anyKpi },
  { prefix: "/admin/kpi/occupancy", allows: office },
  { prefix: "/admin/kpi/revenue", allows: office },
  { prefix: "/admin/kpi/expenses", allows: office },
  { prefix: "/admin/kpi/leads", allows: office },
  { prefix: "/admin/kpi/maintenance", allows: office },
  // The overview shows each person the KPIs of their own role.
  { prefix: "/admin/kpi", allows: anyKpi },
  { prefix: "/admin", allows: backOffice },
  { prefix: "/staff", allows: employees },
  { prefix: "/account", allows: anyone },
  { prefix: "/notifications", allows: anyone },
  { prefix: "/favorites", allows: anyone },
  { prefix: "/update-password", allows: anyone },
];

function normalise(pathname: string): string {
  const path = pathname.toLowerCase().replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  return path === "" ? "/" : path;
}

function ruleFor(pathname: string): Rule | null {
  const path = normalise(pathname);
  return RULES.find((rule) => path === rule.prefix || path.startsWith(`${rule.prefix}/`)) ?? null;
}

export function isProtectedPath(pathname: string): boolean {
  return ruleFor(pathname) !== null;
}

export function decideAccess(pathname: string, viewer: Viewer | null): AccessDecision {
  const rule = ruleFor(pathname);
  if (!rule) return "allow";
  if (!viewer) return "sign-in";
  return rule.allows(viewer) ? "allow" : "forbidden";
}

/** Where a person lands after signing in. */
export function homeFor(viewer: Viewer): string {
  if (backOffice(viewer)) return "/admin";
  if (viewer.role === "employee") return "/staff";
  return "/account";
}
