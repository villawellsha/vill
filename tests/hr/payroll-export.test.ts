import { describe, expect, it } from "vitest";
import { hrLinks } from "@/lib/hr/access";
import { adjustmentText, minutesAsHours, PAYROLL_COLUMNS, payrollCsv, payrollFileName } from "@/lib/hr/payroll-export";
import type { PayrollExportRow } from "@/lib/supabase/database.types";

/** Rule 68: the export as a CSV file. Every name and figure here is made up for the test. */

const row: PayrollExportRow = {
  employee_no: "T-2", full_name: "Test Worker", start_date: "2026-11-01", end_date: "2026-11-15",
  days_worked: 5, regular_minutes: 1843, late_minutes: 17, undertime_minutes: 60, absences: 1,
  overtime_ordinary_minutes: 30, overtime_rest_day_minutes: 180, overtime_regular_holiday_minutes: 0, overtime_special_holiday_minutes: 0,
  paid_leave_days: 1, unpaid_leave_days: 1, regular_holiday_minutes: 480, special_holiday_minutes: 0,
  pay_type: "monthly", rate_centavos: 2_345_678, compensation_effective_date: "2026-11-15",
  adjustments: [{ for_date: "2026-10-20", item: "late_minutes", amount: -10, note: "The gate log shows 08:00" }],
};

describe("rule 68: the payroll-ready CSV", () => {
  it("has one line per employee with every input the rule names, and the rate in force", () => {
    const lines = payrollCsv([row]).trimEnd().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      'Employee number,Name,Period start,Period end,Days worked,Hours worked,Regular minutes,Late minutes,Undertime minutes,Absences,"Overtime minutes, ordinary day","Overtime minutes, rest day","Overtime minutes, regular holiday","Overtime minutes, special day",Paid leave days,Unpaid leave days,Regular holiday minutes,Special day minutes,Pay type,Rate (pesos),Rate in force since,Adjustments for earlier periods',
    );
    // 1843 minutes is 30 hours 43 minutes: 30.72 hours. 2,345,678 centavos is 23456.78 pesos.
    expect(lines[1]).toBe("T-2,Test Worker,2026-11-01,2026-11-15,5,30.72,1843,17,60,1,30,180,0,0,1,1,480,0,Per month,23456.78,2026-11-15,Late minutes -10 for 2026-10-20: The gate log shows 08:00");
  });

  it("contains no computed pay and no private detail", () => {
    const labels = PAYROLL_COLUMNS.map((column) => column.label.toLowerCase()).join(" | ");
    expect(labels).not.toMatch(/gross|net|tax|sss|philhealth|pag-?ibig|tin|contribution|deduction|bank|address|birth|pay due|amount/);
    expect(PAYROLL_COLUMNS.filter((column) => column.kind === "money").map((column) => column.key)).toEqual(["rate_centavos"]);
  });

  it("leaves the pay columns empty when no pay row was in force, and guards a note that looks like a formula", () => {
    const line = payrollCsv([{ ...row, pay_type: null, rate_centavos: null, compensation_effective_date: null, adjustments: [], full_name: "=HYPERLINK(\"x\")" }]).trimEnd().split("\r\n")[1];
    expect(line.endsWith(",480,0,,,,")).toBe(true);
    expect(line).toContain("\"'=HYPERLINK(\"\"x\"\")\"");
  });

  it("writes hours to two places and names the file after the period", () => {
    expect([0, 30, 60, 463, 480, 1843].map(minutesAsHours)).toEqual(["0.00", "0.50", "1.00", "7.72", "8.00", "30.72"]);
    expect(adjustmentText({ for_date: "2026-10-20", item: "absences", amount: 1, note: "Was away" })).toBe("Absences +1 for 2026-10-20: Was away");
    expect(payrollFileName("2026-11-01", "2026-11-15")).toBe("payroll-inputs-2026-11-01-to-2026-11-15.csv");
  });
});

describe("who is offered the pay screens", () => {
  const viewer = (role: string, hrRole: string) => ({ role, hrRole }) as Parameters<typeof hrLinks>[0];
  const hrefs = (role: string, hrRole: string) => hrLinks(viewer(role, hrRole)).map((link) => link.href);

  it("payroll cost: payroll and the admin, also when the payroll officer is not office staff", () => {
    expect(hrefs("employee", "payroll")).toContain("/admin/hr/payroll-cost");
    expect(hrefs("admin", "none")).toContain("/admin/hr/payroll-cost");
    expect(hrefs("employee", "hr")).not.toContain("/admin/hr/payroll-cost");
    expect(hrefs("employee", "supervisor")).not.toContain("/admin/hr/payroll-cost");
  });

  it("pay periods: hr, payroll and the admin, not a supervisor", () => {
    for (const hrRole of ["hr", "payroll"]) expect(hrefs("employee", hrRole)).toContain("/admin/hr/periods");
    expect(hrefs("employee", "supervisor")).not.toContain("/admin/hr/periods");
  });
});
