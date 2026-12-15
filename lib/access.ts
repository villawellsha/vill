// SPEC-07 section 5: who may open what in the booking system. Pure functions,
// so middleware, pages, server actions and tests all use the same table.
//
//   Owner    everything
//   Manager  everything except packages and settings (and the integration page, which is Owner only)
//   Staff    today's and tomorrow's bookings, read-only, no payment details
//
// The app's own password login counts as the Owner.

export type Role = "owner" | "manager" | "staff";

export const ROLE_LABEL: Record<Role, string> = { owner: "Owner", manager: "Manager", staff: "Staff" };

/** Where each role lands, and where it is sent from a page it may not open. */
export function homeFor(role: Role): string {
  return role === "staff" ? "/admin/today" : "/admin";
}

const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(base + "/");

/** True when the role may open the page. Paths outside /admin and /integration are public and not asked about. */
export function mayOpen(role: Role, pathname: string): boolean {
  if (role === "owner") return true;
  if (role === "staff") return under(pathname, "/admin/today");
  return !under(pathname, "/admin/packages") && !under(pathname, "/admin/settings") && !under(pathname, "/integration");
}

/**
 * What a server action needs:
 *   "manage"  bookings, payments, blocks, enquiries: Owner and Manager
 *   "owner"   packages, time slots, settings, the integration page: Owner only
 * Staff have no actions at all: their view is read-only.
 */
export type Permission = "manage" | "owner";

export function mayDo(role: Role, permission: Permission): boolean {
  if (role === "owner") return true;
  return role === "manager" && permission === "manage";
}

export const NOT_ALLOWED = "Your sign-in does not allow this.";
