import { describe, expect, it } from "vitest";
import { decideAccess, homeFor, isProtectedPath, type Viewer } from "@/lib/auth/access";
import { HR_ROLES, ROLES } from "@/lib/auth/roles";

const who = (role: Viewer["role"], hrRole: Viewer["hrRole"] = "none"): Viewer => ({ role, hrRole });

describe("route protection", () => {
  it("public pages need no sign-in", () => {
    for (const path of ["/", "/sign-in", "/sign-up", "/reset-password", "/privacy", "/listing/abc", "/administer", "/accounting", "/staffing"]) {
      expect(isProtectedPath(path), path).toBe(false);
      expect(decideAccess(path, null), path).toBe("allow");
    }
  });

  it("every protected area sends a visitor to sign in", () => {
    for (const path of ["/account", "/account/profile", "/admin", "/admin/users", "/admin/settings", "/admin/hr", "/admin/hr/employees", "/staff", "/staff/leave", "/notifications", "/update-password"]) {
      expect(isProtectedPath(path), path).toBe(true);
      expect(decideAccess(path, null), path).toBe("sign-in");
    }
  });

  it("/account, /notifications and /update-password are open to every signed-in role", () => {
    for (const role of ROLES) {
      expect(decideAccess("/account", who(role))).toBe("allow");
      expect(decideAccess("/account/anything", who(role))).toBe("allow");
      expect(decideAccess("/notifications", who(role))).toBe("allow");
      expect(decideAccess("/update-password", who(role))).toBe("allow");
    }
  });

  it("/admin is for caretaker, staff and admin", () => {
    const result = Object.fromEntries(ROLES.map((role) => [role, decideAccess("/admin/inventory", who(role))]));
    expect(result).toEqual({
      tenant: "forbidden",
      employee: "forbidden",
      caretaker: "allow",
      staff: "allow",
      admin: "allow",
    });
    expect(decideAccess("/admin", who("tenant", "hr"))).toBe("forbidden");
  });

  it("/admin/users and /admin/settings are for admin only", () => {
    for (const path of ["/admin/users", "/admin/settings", "/admin/settings/fees"]) {
      const result = Object.fromEntries(ROLES.map((role) => [role, decideAccess(path, who(role, "payroll"))]));
      expect(result, path).toEqual({
        tenant: "forbidden",
        employee: "forbidden",
        caretaker: "forbidden",
        staff: "forbidden",
        admin: "allow",
      });
    }
  });

  it("/admin/leads is for office staff: a caretaker does not see people's inquiries (SPEC §6.3)", () => {
    for (const path of ["/admin/leads", "/admin/leads/viewings", "/admin/leads/00000000-0000-4000-8000-000000000001"]) {
      const result = Object.fromEntries(ROLES.map((role) => [role, decideAccess(path, who(role))]));
      expect(result, path).toEqual({ tenant: "forbidden", employee: "forbidden", caretaker: "forbidden", staff: "allow", admin: "allow" });
      expect(decideAccess(path, null), path).toBe("sign-in");
    }
  });

  it("/admin/bookings and /admin/leases are for office staff: applications carry IDs and leases are money screens (SPEC §4)", () => {
    for (const path of ["/admin/bookings", "/admin/bookings/applications/00000000-0000-4000-8000-000000000001", "/admin/leases", "/admin/leases/00000000-0000-4000-8000-000000000001"]) {
      const result = Object.fromEntries(ROLES.map((role) => [role, decideAccess(path, who(role))]));
      expect(result, path).toEqual({ tenant: "forbidden", employee: "forbidden", caretaker: "forbidden", staff: "allow", admin: "allow" });
      expect(decideAccess(path, null), path).toBe("sign-in");
    }
  });

  it("/admin/reports and /admin/finance/expenses are for office staff; the payroll officer gets no money screen through hr_role (SPEC §4, §6.3)", () => {
    for (const path of ["/admin/reports", "/admin/reports/rent-roll", "/admin/reports/collections/csv", "/admin/finance/expenses"]) {
      const result = Object.fromEntries(ROLES.map((role) => [role, decideAccess(path, who(role))]));
      expect(result, path).toEqual({ tenant: "forbidden", employee: "forbidden", caretaker: "forbidden", staff: "allow", admin: "allow" });
      expect(decideAccess(path, who("employee", "payroll")), path).toBe("forbidden");
      expect(decideAccess(path, null), path).toBe("sign-in");
    }
  });

  it("/admin/check-in is for caretakers and office staff (rule 49); cancellation policies are for an admin", () => {
    const checkIn = Object.fromEntries(ROLES.map((role) => [role, decideAccess("/admin/check-in", who(role))]));
    expect(checkIn).toEqual({ tenant: "forbidden", employee: "forbidden", caretaker: "allow", staff: "allow", admin: "allow" });
    expect(decideAccess("/admin/check-in", null)).toBe("sign-in");
    const policies = Object.fromEntries(ROLES.map((role) => [role, decideAccess("/admin/settings/policies", who(role))]));
    expect(policies).toEqual({ tenant: "forbidden", employee: "forbidden", caretaker: "forbidden", staff: "forbidden", admin: "allow" });
  });

  it("a person's own applications, bookings and lease need a login and nothing more", () => {
    for (const path of ["/account/applications", "/account/bookings", "/account/lease"]) {
      for (const role of ROLES) expect(decideAccess(path, who(role)), `${path} ${role}`).toBe("allow");
      expect(decideAccess(path, null), path).toBe("sign-in");
    }
  });

  it("/admin/hr is for admin and for anyone holding an hr_role, whatever their role", () => {
    for (const role of ROLES) {
      for (const hrRole of HR_ROLES) {
        const expected = role === "admin" || hrRole !== "none" ? "allow" : "forbidden";
        expect(decideAccess("/admin/hr", who(role, hrRole)), `${role}/${hrRole}`).toBe(expected);
        expect(decideAccess("/admin/hr/pay-periods", who(role, hrRole)), `${role}/${hrRole}`).toBe(expected);
      }
    }
  });

  it("/staff is for every role except tenant", () => {
    const result = Object.fromEntries(ROLES.map((role) => [role, decideAccess("/staff", who(role))]));
    expect(result).toEqual({
      tenant: "forbidden",
      employee: "allow",
      caretaker: "allow",
      staff: "allow",
      admin: "allow",
    });
  });

  it("is not fooled by letter case, a trailing slash or a doubled slash", () => {
    expect(decideAccess("/Admin/Users", who("staff"))).toBe("forbidden");
    expect(decideAccess("/admin/users/", who("staff"))).toBe("forbidden");
    expect(decideAccess("//admin//users", who("staff"))).toBe("forbidden");
    expect(decideAccess("/ADMIN", null)).toBe("sign-in");
  });

  it("sends each role to its own start page after sign-in", () => {
    expect(Object.fromEntries(ROLES.map((role) => [role, homeFor(who(role))]))).toEqual({
      tenant: "/account",
      employee: "/staff",
      caretaker: "/admin",
      staff: "/admin",
      admin: "/admin",
    });
  });
});
