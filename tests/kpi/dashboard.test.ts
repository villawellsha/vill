import { describe, expect, it } from "vitest";
import { alertText, type FiredAlert } from "@/lib/kpi/alerts";
import { planDashboard, readDashboard } from "@/lib/kpi/dashboard";
import type { KpiValue } from "@/lib/kpi/kpis";
import { periodOf } from "@/lib/kpi/periods";
import { barWidths, detailLines } from "@/lib/kpi/present";
import { isMonday, weeklySummaryText } from "@/lib/kpi/weekly";

/** Build step 23, the parts with no database: what a KPI page asks for and how it is written out. */

describe("rule 77: what a dashboard asks for", () => {
  it("each KPI for the period, the one before and the same one last year; then the chart KPI month by month", () => {
    const plan = planDashboard(["occupancy_rate", "vacant_days"], "occupancy_rate", periodOf("quarter", "2027-05-10"));
    expect(plan.requests).toEqual([
      { key: "occupancy_rate", from: "2027-04-01", to: "2027-06-30" },
      { key: "occupancy_rate", from: "2027-01-01", to: "2027-03-31" },
      { key: "occupancy_rate", from: "2026-04-01", to: "2026-06-30" },
      { key: "vacant_days", from: "2027-04-01", to: "2027-06-30" },
      { key: "vacant_days", from: "2027-01-01", to: "2027-03-31" },
      { key: "vacant_days", from: "2026-04-01", to: "2026-06-30" },
      { key: "occupancy_rate", from: "2027-04-01", to: "2027-04-30" },
      { key: "occupancy_rate", from: "2027-05-01", to: "2027-05-31" },
      { key: "occupancy_rate", from: "2027-06-01", to: "2027-06-30" },
    ]);
  });

  it("a month charts the six months that end with it; a year its twelve months", () => {
    const month = planDashboard(["rent_collected"], "rent_collected", periodOf("month", "2027-02-14"));
    expect(month.months.map((item) => item.from)).toEqual(["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]);
    expect(month.previous).toMatchObject({ from: "2027-01-01", to: "2027-01-31" });
    expect(month.lastYear).toMatchObject({ from: "2026-02-01", to: "2026-02-28" });
    expect(planDashboard(["rent_collected"], "rent_collected", periodOf("year", "2027-02-14")).requests).toHaveLength(3 + 12);
  });

  it("a chart KPI that is not on the page (one the role may not see) is left out, so nothing is asked for it", () => {
    const plan = planDashboard(["rent_collected"], "net_operating_income", periodOf("month", "2027-02-14"));
    expect(plan.chartKey).toBeNull();
    expect(plan.requests.every((request) => request.key === "rent_collected")).toBe(true);
    expect(planDashboard([], null, periodOf("month", "2027-02-14")).requests).toEqual([]);
  });

  it("reads the answers back in the same order, and shows no figure for a month that has not begun", () => {
    const plan = planDashboard(["rent_collected"], "rent_collected", periodOf("quarter", "2027-05-10"));
    const values: KpiValue[] = plan.requests.map((request, index) => ({ ...request, value: (index + 1) * 100, detail: {}, target: null }));
    const read = readDashboard(plan, values, "2027-05-10");
    expect(read?.cards).toHaveLength(1);
    expect([read?.cards[0].current.value, read?.cards[0].previous.value, read?.cards[0].lastYear.value]).toEqual([100, 200, 300]);
    expect(read?.chart.map((point) => [point.month.from, point.value, point.future])).toEqual([
      ["2027-04-01", 400, false],
      ["2027-05-01", 500, false],
      ["2027-06-01", null, true],
    ]);
    expect(readDashboard(plan, values.slice(1), "2027-05-10")).toBeNull();
  });
});

describe("how figures are written out", () => {
  it("bars are a share of the largest value; nothing recorded is an empty bar", () => {
    expect(barWidths([50, 100, null, 25])).toEqual([50, 100, 0, 25]);
    expect(barWidths([-200, 100])).toEqual([100, 50]);
    expect(barWidths([0, null])).toEqual([0, 0]);
    expect(barWidths([])).toEqual([]);
  });

  it("the small print repeats what the KPI function answered", () => {
    expect(detailLines("collection_rate", { rent_collected: 900000, rent_billed: 1000000 })).toEqual([
      { label: "Rent collected", value: "₱9,000.00" },
      { label: "Rent billed", value: "₱10,000.00" },
    ]);
    expect(detailLines("occupancy_rate", { occupied_days: 45, offered_days: 60, days_recorded: 30 }).map((line) => line.value)).toEqual(["45", "60", "30"]);
    expect(detailLines("headcount", { as_of: "2027-02-14" })).toEqual([{ label: "As of", value: "Feb 14, 2027" }]);
    expect(detailLines("payroll_cost_ratio", { payroll: 123 })).toEqual([]);
  });

  it("rule 81: expenses by category says the payroll line is not shown when the answer left it out", () => {
    const staff = detailLines("expenses_by_category", { payroll_included: false, by_category: { repairs: 150000 } });
    expect(staff.at(-1)).toEqual({ label: "Payroll", value: "Not shown for your role" });
    expect(staff.filter((line) => line.label === "Payroll")).toHaveLength(1);
    const admin = detailLines("expenses_by_category", { payroll_included: true, by_category: { repairs: 150000, payroll: 5000000 } });
    expect(admin.find((line) => line.label === "Payroll")?.value).toBe("₱50,000.00");
  });
});

describe("rule 79: the alert message", () => {
  const alert = (over: Partial<FiredAlert>): FiredAlert => ({ kpi_key: "occupancy_rate", period_start: "2027-01-01", measured_from: "2027-01-01", measured_to: "2027-01-31", side: "below", level: 90, value: 84.5, ...over });

  it("names the KPI, the period, the figure and the level", () => {
    expect(alertText(alert({}))).toEqual({ title: "KPI alert: Occupancy rate", body: "Occupancy rate for January 2027 is 84.5%, below the alert level of 90%." });
    expect(alertText(alert({ kpi_key: "arrears", side: "above", level: 5000000, value: 6250000, measured_to: "2027-02-14" }))?.body).toBe("Arrears as of Feb 14, 2027 is ₱62,500.00, above the alert level of ₱50,000.00.");
  });

  it("rule 81: a KPI that involves payroll cost gives no figure in the message", () => {
    for (const key of ["payroll_cost_ratio", "net_operating_income"]) {
      const text = alertText(alert({ kpi_key: key, level: 31, value: 4321 }));
      expect(text?.body).toMatch(/has passed its alert level\. Open the alerts list/);
      expect(`${text?.title} ${text?.body}`).not.toMatch(/31|4321|43\.21/);
    }
  });

  it("an unknown KPI gives no message", () => {
    expect(alertText(alert({ kpi_key: "profit" }))).toBeNull();
  });
});

describe("rule 81: the weekly summary text", () => {
  it("Monday is told from the date alone", () => {
    expect(isMonday("2026-02-09")).toBe(true);
    expect(isMonday("2026-02-08")).toBe(false);
    expect(isMonday("2027-01-04")).toBe(true);
  });

  it("one line per KPI, with the target when there is one and the day for a figure on one day", () => {
    const week = { from: "2026-02-02", to: "2026-02-08" };
    const text = weeklySummaryText(week, [
      { key: "occupancy_rate", ...week, value: 87.5, detail: {}, target: 90 },
      { key: "rent_collected", ...week, value: 1250000, detail: {}, target: null },
      { key: "arrears", ...week, value: 300000, detail: {}, target: null },
      { key: "collection_rate", ...week, value: null, detail: {}, target: null },
    ]);
    expect(text.title).toBe("Weekly summary: Feb 2, 2026 to Feb 8, 2026");
    expect(text.body.split("\n")).toEqual([
      "All properties, Feb 2, 2026 to Feb 8, 2026.",
      "Occupancy rate: 87.5% (target 90%)",
      "Rent collected: ₱12,500.00",
      "Arrears, as of Feb 8, 2026: ₱3,000.00",
      "Collection rate: —",
    ]);
  });
});
