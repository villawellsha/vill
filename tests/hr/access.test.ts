import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";
import { decideAccess, type Viewer } from "@/lib/auth/access";
import { hrLinks, hrPowers, STAFF_LINKS } from "@/lib/hr/access";
import { isHrFilePath, PRIVATE_FIELDS } from "@/lib/hr/constants";

const viewer = (role: Viewer["role"], hrRole: Viewer["hrRole"] = "none"): Viewer => ({ role, hrRole });

describe("SPEC §4: what each hr_role may do on the HR screens", () => {
  it("the admin holds every hr_role", () => {
    expect(hrPowers(viewer("admin"))).toEqual({ hr: true, payroll: true, supervisor: true, readsPrivate: true });
  });

  it("hr keeps records and private details but not pay; payroll reads private details and keeps pay; a supervisor does neither", () => {
    expect(hrPowers(viewer("employee", "hr"))).toEqual({ hr: true, payroll: false, supervisor: false, readsPrivate: true });
    expect(hrPowers(viewer("employee", "payroll"))).toEqual({ hr: false, payroll: true, supervisor: false, readsPrivate: true });
    expect(hrPowers(viewer("employee", "supervisor"))).toEqual({ hr: false, payroll: false, supervisor: true, readsPrivate: false });
  });

  it("office staff without an hr_role have no HR power, and cannot open /admin/hr", () => {
    expect(hrPowers(viewer("staff"))).toEqual({ hr: false, payroll: false, supervisor: false, readsPrivate: false });
    for (const role of ["staff", "caretaker", "employee", "tenant"] as const) {
      expect(decideAccess("/admin/hr/employees", viewer(role)), role).toBe("forbidden");
    }
    expect(decideAccess("/admin/hr/employees", null)).toBe("sign-in");
    expect(decideAccess("/admin/hr/employees", viewer("employee", "payroll"))).toBe("allow");
  });

  it("every HR link is under /admin/hr and every staff link under /staff", () => {
    for (const hrRole of ["supervisor", "hr", "payroll"] as const) {
      const links = hrLinks(viewer("employee", hrRole));
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) expect(link.href).toMatch(/^\/admin\/hr(\/|$)/);
    }
    for (const link of STAFF_LINKS) expect(link.href).toMatch(/^\/staff(\/|$)/);
    expect(decideAccess("/staff/documents", viewer("tenant"))).toBe("forbidden");
    expect(decideAccess("/staff/documents", viewer("employee"))).toBe("allow");
  });
});

describe("SPEC §7: HR pages are never stored and never indexed", () => {
  it("next.config.ts sends no-store and noindex for /admin/hr and /staff, and for nothing else", async () => {
    // Build step 24 added a rule for every page (framing, type guessing, referrer); it sets neither of these two headers.
    const all = await nextConfig.headers!();
    const rules = all.filter((rule) => rule.headers.some((header) => header.key === "Cache-Control" || header.key === "X-Robots-Tag"));
    expect(all.filter((rule) => !rules.includes(rule)).map((rule) => rule.source)).toEqual(["/:path*"]);
    expect(rules.map((rule) => rule.source).sort()).toEqual(["/admin/hr", "/admin/hr/:path*", "/staff", "/staff/:path*"]);
    for (const rule of rules) {
      expect(rule.headers).toEqual([
        { key: "Cache-Control", value: "private, no-store" },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
      ]);
    }
  });
});

describe("rule 55 and HR files", () => {
  it("the private fields are the ones the table keeps, each once", () => {
    const names = PRIVATE_FIELDS.map((field) => field.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining(["birth_date", "home_address", "sss_no", "philhealth_no", "pagibig_no", "tin", "bank_account_no"]));
  });

  it("an HR file name is <employee id>/<random id>.<ext>, for that employee only", () => {
    const employee = "3f0e8a52-0f1c-4a55-9b1e-0d5a3c6f7a11";
    const file = "0b0e8a52-0f1c-4a55-9b1e-0d5a3c6f7a22";
    expect(isHrFilePath(`${employee}/${file}.pdf`, employee)).toBe(true);
    expect(isHrFilePath(`${file}/${file}.pdf`, employee)).toBe(false);
    expect(isHrFilePath(`${employee}/contracts/${file}.pdf`, employee)).toBe(false);
    expect(isHrFilePath(`${employee}/${file}.exe`, employee)).toBe(false);
    expect(isHrFilePath(`${employee}/../${file}.pdf`, employee)).toBe(false);
    expect(isHrFilePath(null, employee)).toBe(false);
  });
});
