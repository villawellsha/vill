import { describe, expect, it } from "vitest";
import { centavosToPlain, csvText, toCsv } from "@/lib/kpi/csv";
import { filterQuery, isReportName, monthStart, readFilters, REPORT_NAMES, reportCsv, reportFileName, REPORTS, reportTotals } from "@/lib/kpi/reports";
import { categoriesFor, EXPENSE_CATEGORIES } from "@/lib/expenses/constants";

/** Build step 17: the reports and their CSV files (SPEC §6.3, rule 70). Everything here is made up for the test. */

describe("CSV", () => {
  it("writes money as plain pesos with integer maths", () => {
    expect(centavosToPlain(123450)).toBe("1234.50");
    expect(centavosToPlain(5)).toBe("0.05");
    expect(centavosToPlain(0)).toBe("0.00");
    expect(centavosToPlain(-250075)).toBe("-2500.75");
    expect(centavosToPlain(99999999999)).toBe("999999999.99");
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(csvText("Unit 1, Bed A")).toBe('"Unit 1, Bed A"');
    expect(csvText('The "blue" room')).toBe('"The ""blue"" room"');
    expect(csvText("two\nlines")).toBe('"two\nlines"');
    expect(csvText("plain")).toBe("plain");
  });

  it("a cell that a spreadsheet would run as a formula is made plain text", () => {
    for (const start of ["=", "+", "-", "@", "\t", "\r"]) {
      expect(csvText(`${start}SUM(A1:A9)`).replace(/^"/, "").startsWith("'"), start).toBe(true);
    }
    expect(csvText('=HYPERLINK("http://example.test","x")')).toBe(`"'=HYPERLINK(""http://example.test"",""x"")"`);
  });

  it("makes one header line and one line per row, and leaves empty what is missing", () => {
    const csv = toCsv(
      [
        { key: "place", label: "Unit or bed", kind: "text" },
        { key: "day", label: "Date", kind: "date" },
        { key: "amount", label: "Amount", kind: "money" },
        { key: "count", label: "Count", kind: "number" },
      ],
      [
        { place: "Test Unit, A", day: "2027-01-05", amount: 1000050, count: 3 },
        { place: "-Test", day: null, amount: null, count: undefined },
        { place: "Test", day: "2027-01-06", amount: -100, count: 0 },
      ],
    );
    expect(csv).toBe('Unit or bed,Date,Amount,Count\r\n"Test Unit, A",2027-01-05,10000.50,3\r\n\'-Test,,,\r\nTest,2027-01-06,-1.00,0\r\n');
  });

  it("a negative amount is a number, not a guarded text cell", () => {
    expect(toCsv([{ key: "a", label: "A", kind: "money" }], [{ a: -5000 }])).toBe("A\r\n-50.00\r\n");
  });
});

describe("reports", () => {
  it("there are the six reports of SPEC §6.3, each with columns and a title", () => {
    expect([...REPORT_NAMES]).toEqual(["rent-roll", "collections", "arrears", "deposits", "occupancy", "expenses"]);
    for (const name of REPORT_NAMES) {
      expect(REPORTS[name].name).toBe(name);
      expect(REPORTS[name].title.length).toBeGreaterThan(3);
      expect(REPORTS[name].columns.length).toBeGreaterThan(3);
      expect(new Set(REPORTS[name].columns.map((column) => column.key)).size).toBe(REPORTS[name].columns.length);
    }
    expect(isReportName("rent-roll")).toBe(true);
    expect(isReportName("payroll")).toBe(false);
    expect(isReportName(undefined)).toBe(false);
  });

  it("the filters default to this month so far and all properties, and ignore anything that is not a date or an id", () => {
    const today = "2027-03-18";
    expect(monthStart(today)).toBe("2027-03-01");
    expect(readFilters({}, today)).toEqual({ from: "2027-03-01", to: today, propertyId: null });
    expect(readFilters({ from: "2027-01-01", to: "2027-01-31", property: "00000000-0000-4000-8000-000000000001" }, today)).toEqual({ from: "2027-01-01", to: "2027-01-31", propertyId: "00000000-0000-4000-8000-000000000001" });
    expect(readFilters({ from: "2027-02-30", to: "2027-03-01" }, today)).toEqual({ from: "2027-03-01", to: today, propertyId: null });
    expect(readFilters({ from: "2027-03-10", to: "2027-03-01" }, today)).toEqual({ from: "2027-03-01", to: today, propertyId: null });
    expect(readFilters({ from: ["2027-01-01", "x"], to: "2027-01-31", property: "1 or 1=1" }, today)).toEqual({ from: "2027-03-01", to: today, propertyId: null });
  });

  it("the CSV link carries the same filters, and the file is named for the report and its dates", () => {
    const filters = { from: "2027-01-01", to: "2027-01-31", propertyId: "00000000-0000-4000-8000-000000000001" };
    expect(filterQuery(REPORTS.collections, filters)).toBe("?from=2027-01-01&to=2027-01-31&property=00000000-0000-4000-8000-000000000001");
    expect(filterQuery(REPORTS["rent-roll"], { ...filters, propertyId: null })).toBe("");
    expect(reportFileName(REPORTS.collections, filters, "2027-03-18")).toBe("collections-2027-01-01-to-2027-01-31.csv");
    expect(reportFileName(REPORTS.arrears, filters, "2027-03-18")).toBe("arrears-2027-03-18.csv");
  });

  it("totals add up the money columns only, and the CSV has every column of the report", () => {
    const rows = [
      { property: "Test Property", place: "Test Unit", tenant: "Test Tenant", lease_status: "Active", received_centavos: 2000000, deducted_centavos: 500000, refunded_centavos: 0, held_centavos: 1500000 },
      { property: "Test Property", place: "Test Unit 2", tenant: "Test Tenant 2", lease_status: "Ended", received_centavos: 1000000, deducted_centavos: 0, refunded_centavos: 1000000, held_centavos: 0 },
    ];
    expect(reportTotals(REPORTS.deposits, rows)).toEqual({ received_centavos: 3000000, deducted_centavos: 500000, refunded_centavos: 1000000, held_centavos: 1500000 });
    expect(reportCsv(REPORTS.deposits, rows).split("\r\n")).toEqual([
      "Property,Unit or bed,Tenant,Lease,Received,Deducted,Returned,Held",
      "Test Property,Test Unit,Test Tenant,Active,20000.00,5000.00,0.00,15000.00",
      "Test Property,Test Unit 2,Test Tenant 2,Ended,10000.00,0.00,10000.00,0.00",
      "",
    ]);
  });
});

describe("payroll cost is offered only to the admin and the payroll officer", () => {
  it("everyone else is not offered the payroll category", () => {
    expect(categoriesFor({ role: "admin", hrRole: "none" })).toEqual(EXPENSE_CATEGORIES);
    expect(categoriesFor({ role: "staff", hrRole: "payroll" })).toEqual(EXPENSE_CATEGORIES);
    for (const viewer of [{ role: "staff", hrRole: "none" }, { role: "staff", hrRole: "hr" }, { role: "staff", hrRole: "supervisor" }, { role: "caretaker", hrRole: "none" }]) {
      expect(categoriesFor(viewer)).not.toContain("payroll");
    }
  });
});
