// Who may do what in the shop's admin (SPEC-07 section 5). No imports, so the
// same table is used by middleware, by every page and by every server action.
//
//   Owner    everything
//   Manager  orders only
//   Staff    no access (back to the launcher)
//
// Signing in with the shop's own admin password is the Owner.

export type AdminRole = "owner" | "manager";
/** "orders" = the order screens and their actions; "owner" = everything else in the admin. */
export type Area = "orders" | "owner";

export function areaOf(pathname: string): Area {
  return pathname === "/admin/orders" || pathname.startsWith("/admin/orders/") ? "orders" : "owner";
}

export const roleMay = (role: AdminRole, area: Area): boolean => role === "owner" || area === "orders";

/** The admin role of a request: the shop's own session wins; otherwise the suite role, where Staff has none. */
export function adminRole(ownSession: boolean, suiteRole: "owner" | "manager" | "staff" | null): AdminRole | null {
  if (ownSession) return "owner";
  return suiteRole === "owner" || suiteRole === "manager" ? suiteRole : null;
}

export const homeFor = (role: AdminRole): string => (role === "owner" ? "/admin" : "/admin/orders");

export const ROLE_LABEL: Record<AdminRole, string> = { owner: "Owner", manager: "Manager" };
