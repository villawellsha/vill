import { describe, expect, it } from "vitest";
import { decideAccess, type Viewer } from "@/lib/auth/access";
import { canSeeAudience, canSeeKpi, isKpiKey, KPI_KEYS, KPIS, visibleKpis } from "@/lib/kpi/definitions";
import { change, formatKpi, meetsTarget } from "@/lib/kpi/format";
import * as kpis from "@/lib/kpi/kpis";
import { isOpenPeriod, lastWeek, monthsOf, periodAt, periodOf, previousPeriod, readPeriod, samePeriodLastYear, shiftPeriod, trendMonths } from "@/lib/kpi/periods";
import { parseTargetValue } from "@/lib/kpi/targets";

/** Build step 22: the KPI list, who sees what, periods and formats (rules 70, 75, 77, 81). Pure: no database. */

const who = (role: Viewer["role"], hrRole: Viewer["hrRole"] = "none"): Viewer => ({ role, hrRole });

describe("rule 75: the list of KPIs", () => {
  it("has the 22 KPIs of rule 75, each with a name, a unit and an audience", () => {
    expect(KPI_KEYS).toHaveLength(22);
    expect(new Set(KPI_KEYS).size).toBe(22);
    for (const key of KPI_KEYS) {
      expect(KPIS[key].key).toBe(key);
      expect(KPIS[key].name.length).toBeGreaterThan(5);
    }
    expect(isKpiKey("occupancy_rate")).toBe(true);
    expect(isKpiKey("profit")).toBe(false);
  });

  it("rule 70: there is exactly one function per KPI in lib/kpi/kpis.ts, and the lookup by key points at it", () => {
    expect(Object.keys(kpis.KPI_FUNCTIONS).sort()).toEqual([...KPI_KEYS].sort());
    const exported = Object.entries(kpis).filter(([name, item]) => typeof item === "function" && !["asPerson", "asSystem", "kpiBatch"].includes(name));
    expect(exported).toHaveLength(22);
    expect(new Set(Object.values(kpis.KPI_FUNCTIONS)).size).toBe(22);
    for (const [, item] of exported) expect(Object.values(kpis.KPI_FUNCTIONS)).toContain(item);
  });
});

describe("rule 81: who sees which KPI on the screens", () => {
  it("money KPIs for office staff and the admin; HR KPIs for hr, payroll and the admin; payroll figures for payroll and the admin", () => {
    const table = (viewer: Viewer | null) => (["money", "money_payroll", "hr", "payroll"] as const).filter((audience) => canSeeAudience(viewer, audience));
    expect(table(who("admin"))).toEqual(["money", "money_payroll", "hr", "payroll"]);
    expect(table(who("staff"))).toEqual(["money"]);
    expect(table(who("staff", "payroll"))).toEqual(["money", "money_payroll", "hr", "payroll"]);
    expect(table(who("staff", "hr"))).toEqual(["money", "hr"]);
    expect(table(who("employee", "hr"))).toEqual(["hr"]);
    expect(table(who("employee", "payroll"))).toEqual(["hr", "payroll"]);
    for (const viewer of [who("tenant"), who("employee"), who("caretaker"), who("employee", "supervisor"), who("caretaker", "supervisor"), null]) expect(table(viewer)).toEqual([]);
  });

  it("office staff never get net operating income or the payroll cost ratio; hr never gets the payroll cost ratio", () => {
    expect(canSeeKpi(who("staff"), "net_operating_income")).toBe(false);
    expect(canSeeKpi(who("staff"), "payroll_cost_ratio")).toBe(false);
    expect(canSeeKpi(who("employee", "hr"), "payroll_cost_ratio")).toBe(false);
    expect(visibleKpis(who("staff"))).toHaveLength(15);
    expect(visibleKpis(who("employee", "hr"))).toEqual(["headcount", "attendance_rate", "late_rate", "leave_days_taken", "overtime_hours"]);
    expect(visibleKpis(who("admin"))).toEqual([...KPI_KEYS]);
  });

  it("the KPI pages: money pages for office staff, the HR page for hr and payroll, targets and settings for the admin", () => {
    const people = { tenant: who("tenant"), employee: who("employee"), caretaker: who("caretaker"), staff: who("staff"), admin: who("admin"), hr: who("employee", "hr"), payroll: who("employee", "payroll"), supervisor: who("employee", "supervisor") };
    const allowed = (path: string) => Object.entries(people).filter(([, viewer]) => decideAccess(path, viewer) === "allow").map(([name]) => name);
    for (const page of ["occupancy", "revenue", "expenses", "leads", "maintenance"]) expect(allowed(`/admin/kpi/${page}`), page).toEqual(["staff", "admin"]);
    expect(allowed("/admin/kpi/hr")).toEqual(["admin", "hr", "payroll"]);
    expect(allowed("/admin/kpi")).toEqual(["staff", "admin", "hr", "payroll"]);
    expect(allowed("/admin/kpi/definitions")).toEqual(["staff", "admin", "hr", "payroll"]);
    expect(allowed("/admin/kpi/alerts")).toEqual(["staff", "admin", "hr", "payroll"]);
    expect(allowed("/admin/kpi/targets")).toEqual(["admin"]);
    expect(allowed("/admin/kpi/settings")).toEqual(["admin"]);
    expect(decideAccess("/admin/kpi", null)).toBe("sign-in");
    expect(decideAccess("/admin/kpi/hr", null)).toBe("sign-in");
  });
});

describe("rule 77: month, quarter or year, with the previous period and the same period last year", () => {
  it("the period that holds a day", () => {
    expect(periodOf("month", "2027-02-14")).toEqual({ kind: "month", from: "2027-02-01", to: "2027-02-28", label: "February 2027" });
    expect(periodOf("month", "2028-02-29")).toEqual({ kind: "month", from: "2028-02-01", to: "2028-02-29", label: "February 2028" });
    expect(periodOf("quarter", "2027-05-31")).toEqual({ kind: "quarter", from: "2027-04-01", to: "2027-06-30", label: "Q2 2027" });
    expect(periodOf("quarter", "2027-12-31")).toEqual({ kind: "quarter", from: "2027-10-01", to: "2027-12-31", label: "Q4 2027" });
    expect(periodOf("year", "2027-07-04")).toEqual({ kind: "year", from: "2027-01-01", to: "2027-12-31", label: "2027" });
  });

  it("the previous period and the same period last year, across a year end", () => {
    expect(previousPeriod(periodOf("month", "2027-01-10"))).toMatchObject({ from: "2026-12-01", to: "2026-12-31", label: "December 2026" });
    expect(previousPeriod(periodOf("quarter", "2027-02-10"))).toMatchObject({ from: "2026-10-01", to: "2026-12-31", label: "Q4 2026" });
    expect(previousPeriod(periodOf("year", "2027-02-10"))).toMatchObject({ from: "2026-01-01", to: "2026-12-31" });
    expect(samePeriodLastYear(periodOf("month", "2028-02-29"))).toMatchObject({ from: "2027-02-01", to: "2027-02-28" });
    expect(samePeriodLastYear(periodOf("quarter", "2027-08-01"))).toMatchObject({ from: "2026-07-01", to: "2026-09-30", label: "Q3 2026" });
    expect(shiftPeriod(periodOf("month", "2026-12-05"), 1)).toMatchObject({ from: "2027-01-01", to: "2027-01-31" });
  });

  it("the months a chart covers: the months of a quarter or year, or the six months ending with a month", () => {
    expect(monthsOf(periodOf("quarter", "2027-05-01")).map((month) => month.from)).toEqual(["2027-04-01", "2027-05-01", "2027-06-01"]);
    expect(monthsOf(periodOf("year", "2027-05-01"))).toHaveLength(12);
    expect(trendMonths(periodOf("month", "2027-02-01")).map((month) => month.from)).toEqual(["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]);
    expect(trendMonths(periodOf("year", "2027-02-01"))).toHaveLength(12);
  });

  it("reads the period from the address and falls back to this month", () => {
    expect(readPeriod({ period: "quarter", at: "2027-05" }, "2026-12-19")).toMatchObject({ kind: "quarter", from: "2027-04-01" });
    expect(readPeriod({}, "2026-12-19")).toMatchObject({ kind: "month", from: "2026-12-01", to: "2026-12-31" });
    expect(readPeriod({ period: "decade", at: "2027-13" }, "2026-12-19")).toMatchObject({ kind: "month", from: "2026-12-01" });
    expect(readPeriod({ period: ["year", "month"], at: "1500-01" }, "2026-12-19")).toMatchObject({ kind: "month", from: "2026-12-01" });
    expect(periodAt(periodOf("quarter", "2027-05-31"))).toBe("2027-04");
    expect(isOpenPeriod(periodOf("month", "2026-12-01"), "2026-12-19")).toBe(true);
    expect(isOpenPeriod(periodOf("month", "2026-11-01"), "2026-12-19")).toBe(false);
  });

  it("last week is Monday to Sunday before the week of today", () => {
    // 2026-12-21 is a Monday; 2026-12-19 a Saturday.
    expect(lastWeek("2026-12-21")).toEqual({ from: "2026-12-14", to: "2026-12-20" });
    expect(lastWeek("2026-12-19")).toEqual({ from: "2026-12-07", to: "2026-12-13" });
    expect(lastWeek("2027-01-03")).toEqual({ from: "2026-12-21", to: "2026-12-27" });
  });
});

describe("how a figure is written", () => {
  it("pesos from centavos, percents and hours to one decimal, a dash for nothing", () => {
    expect(formatKpi(1_516_129, "centavos")).toBe("₱15,161.29");
    expect(formatKpi(-70_000, "centavos")).toBe("-₱700.00");
    expect(formatKpi(83.9, "percent")).toBe("83.9%");
    expect(formatKpi(100, "percent")).toBe("100%");
    expect(formatKpi(1, "days")).toBe("1 day");
    expect(formatKpi(41, "days")).toBe("41 days");
    expect(formatKpi(18, "hours")).toBe("18 h");
    expect(formatKpi(1.5, "hours")).toBe("1.5 h");
    expect(formatKpi(1234, "count")).toBe("1,234");
    expect(formatKpi(null, "percent")).toBe("—");
    expect(formatKpi(undefined, "centavos")).toBe("—");
  });

  it("a target is met at or above it when up is good, at or below it when down is good", () => {
    expect(meetsTarget(90, 90, "up")).toBe(true);
    expect(meetsTarget(89.9, 90, "up")).toBe(false);
    expect(meetsTarget(5, 10, "down")).toBe(true);
    expect(meetsTarget(11, 10, "down")).toBe(false);
    expect(meetsTarget(null, 10, "down")).toBeNull();
    expect(meetsTarget(11, null, "up")).toBeNull();
    expect(change(83.9, 80)).toBe(3.9);
    expect(change(null, 80)).toBeNull();
  });

  it("a typed target: pesos become centavos, other units are numbers, empty means no target", () => {
    expect(parseTargetValue("250,000.50", "centavos")).toEqual({ ok: true, value: 25_000_050 });
    expect(parseTargetValue("-5000", "centavos")).toEqual({ ok: true, value: -500_000 });
    expect(parseTargetValue("92.5", "percent")).toEqual({ ok: true, value: 92.5 });
    expect(parseTargetValue("95%", "percent")).toEqual({ ok: true, value: 95 });
    expect(parseTargetValue("", "percent")).toEqual({ ok: true, value: null });
    expect(parseTargetValue("  ", "centavos")).toEqual({ ok: true, value: null });
    expect(parseTargetValue("lots", "count").ok).toBe(false);
    expect(parseTargetValue("1001", "percent").ok).toBe(false);
    expect(parseTargetValue("1.55", "days").ok).toBe(false);
    expect(parseTargetValue("abc", "centavos").ok).toBe(false);
  });
});
