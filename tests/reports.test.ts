import { describe, expect, it } from "vitest";
import { saveAttendance } from "@/lib/attendance";
import { parseCsv, toCsv } from "@/lib/csv";
import { dashboardData } from "@/lib/dashboard";
import { run } from "@/lib/db-core";
import { approveRequest, fileRequest } from "@/lib/leave";
import { addSalaryEntry } from "@/lib/employees";
import { monthlyReport, reportCsv, REPORT_COLUMNS } from "@/lib/reports";
import { seed } from "@/lib/seed";
import { addHoliday, fixture, testDb, TODAY } from "./helpers";

describe("8. monthly report", () => {
  for (const today of ["2026-12-13", "2026-07-15", "2027-01-02"]) {
    it(`balances for every seeded employee (seeded ${today})`, async () => {
      const db = await testDb();
      await seed(db, today);
      for (const month of [today.slice(0, 7), today < "2026-12-31" ? "2026-06" : "2026-12", "2026-11"]) {
        const rows = await monthlyReport(db, month, today);
        for (const r of rows) {
          expect(r.days_present + r.days_absent + r.paid_leave_days + r.unpaid_leave_days, `${r.employee_no} ${month}`).toBe(r.working_days);
        }
      }
      const rows = await monthlyReport(db, today.slice(0, 7), today);
      expect(rows.length).toBeGreaterThanOrEqual(11);
      // Sorted by department, then last name.
      const keys = rows.map((r) => `${r.department}|${r.last_name}`);
      expect(keys).toEqual([...keys].sort((a, b) => a.localeCompare(b)));
    });
  }

  it("produces the expected totals for a hand-built month", async () => {
    const f = await fixture();
    const id = await f.addEmployee({ no: "0042", first: "Ana", last: "Peñaflor", hired: "2026-06-03", salary: 2000000 });
    await addSalaryEntry(f.db, id, { effective_date: "2026-06-16", monthly_salary: 2500000, note: null }, TODAY);
    await addSalaryEntry(f.db, id, { effective_date: "2026-07-01", monthly_salary: 9900000, note: null }, TODAY);
    await addHoliday(f.db, "2026-06-12", "Independence Day");
    const save = (date: string, time_in: string, time_out: string | null) =>
      saveAttendance(f.db, { employee_id: id, date, time_in, time_out, note: null }, { today: TODAY });
    // June 2026: hired Wed 3rd. Working days 3-5, 8-11 (12th is a holiday), 15-19, 22-26, 29-30 = 19.
    for (const d of ["03", "04", "05", "08", "09", "10", "15", "16", "17", "22", "23"]) await save(`2026-06-${d}`, "09:00", "18:00");
    await save("2026-06-11", "09:20", "18:00"); // late 20
    await save("2026-06-18", "09:05", "17:30"); // late 5, undertime 30
    await save("2026-06-19", "09:00", null); // incomplete
    await save("2026-06-12", "10:00", "15:00"); // holiday work
    await save("2026-06-13", "10:00", null); // rest-day work, incomplete
    await approveRequest(f.db, (await fileRequest(f.db, { employee_id: id, leave_type_id: f.vacation, date_from: "2026-06-24", date_to: "2026-06-25", reason: "x" })));
    await approveRequest(f.db, (await fileRequest(f.db, { employee_id: id, leave_type_id: f.unpaid, date_from: "2026-06-26", date_to: "2026-06-28", reason: "x" })));
    // 29th and 30th: no record, so absent.
    const [row] = await monthlyReport(f.db, "2026-06", TODAY);
    expect(row).toMatchObject({
      employee_no: "0042",
      last_name: "Peñaflor",
      base_monthly_salary: 2500000,
      working_days: 19,
      days_present: 14,
      days_absent: 2,
      late_count: 2,
      late_minutes: 25,
      undertime_minutes: 30,
      paid_leave_days: 2,
      unpaid_leave_days: 1,
      incomplete_records: 2,
      rest_day_or_holiday_work_days: 2,
    });
    // May: not yet employed, so no row at all.
    expect(await monthlyReport(f.db, "2026-05", TODAY)).toHaveLength(0);
  });

  it("counts the current month only up to yesterday, and nothing for a future month", async () => {
    const f = await fixture();
    await f.addEmployee();
    // July 2026 up to Tue 14th: 1-3, 6-10, 13-14 = 10 working days.
    expect((await monthlyReport(f.db, "2026-07", TODAY))[0]).toMatchObject({ working_days: 10, days_absent: 10, days_present: 0 });
    expect((await monthlyReport(f.db, "2026-08", TODAY))[0].working_days).toBe(0);
  });
});

describe("9. resigned employees", () => {
  it("are left out of the headcount but included in the report for their final month", async () => {
    const f = await fixture();
    await f.addEmployee({ no: "STAY" });
    await f.addEmployee({ no: "GONE", separated: "2026-06-05" });
    const data = await dashboardData(f.db, TODAY);
    expect(data.headcount).toBe(1);
    expect(data.byDepartment).toEqual([{ name: "Operations", n: 1 }]);
    const june = await monthlyReport(f.db, "2026-06", TODAY);
    expect(june.map((r) => r.employee_no).sort()).toEqual(["GONE", "STAY"]);
    expect(june.find((r) => r.employee_no === "GONE")).toMatchObject({ working_days: 5, employment_status: "resigned" });
    expect((await monthlyReport(f.db, "2026-07", TODAY)).map((r) => r.employee_no)).toEqual(["STAY"]);
  });

  it("the seeded resigned employee is not on the dashboard", async () => {
    const db = await testDb();
    await seed(db, "2026-12-14");
    const data = await dashboardData(db, "2026-12-14");
    expect(data.headcount).toBe(11);
    expect(data.onLeaveToday).toHaveLength(1);
    expect(data.pending).toHaveLength(2);
    expect(data.birthdays.length).toBeGreaterThanOrEqual(2);
  });
});

describe("10. CSV export", () => {
  it("starts with a byte-order mark, uses CRLF, and neutralises formulas", async () => {
    const f = await fixture();
    await f.addEmployee({ no: "0007", first: "=HYPERLINK(\"http://x\")", last: "+Cruz, Jr." });
    await f.addEmployee({ no: "A-1", first: "Niño", last: "@Reyes" });
    await run(f.db, "UPDATE employees SET first_name = '-Dash' WHERE employee_no = 'A-1'");
    const csv = reportCsv(await monthlyReport(f.db, "2026-06", TODAY));
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.split("\r\n").length).toBe(5); // header, 2 rows, TOTAL, trailing newline
    expect(csv.includes("\n\n")).toBe(false);
    const records = parseCsv(csv).map((r) => r.cells);
    expect(records[0]).toEqual([...REPORT_COLUMNS]);
    const first = records.find((r) => r[1] === "'+Cruz, Jr.")!;
    expect(first[0]).toBe('="0007"'); // keeps the leading zeros in Excel
    expect(first[2]).toBe("'=HYPERLINK(\"http://x\")");
    expect(first[6]).toBe("25000.00");
    const second = records.find((r) => r[1] === "'@Reyes")!;
    expect(second[0]).toBe("A-1");
    expect(second[2]).toBe("'-Dash");
    const total = records[records.length - 1];
    expect(total[0]).toBe("TOTAL");
    expect(total[6]).toBe("");
    expect(Number(total[7])).toBe(44); // 22 working days in June 2026, twice
  });

  it("writes plain cells and quotes only when needed", async () => {
    expect(toCsv([["a", 1, "x,y"], [{ excelText: "007" }, "ñ", 'q"q']])).toBe('﻿a,1,"x,y"\r\n"=""007""",ñ,"q""q"\r\n');
  });
});
