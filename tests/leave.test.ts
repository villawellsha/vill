import { beforeEach, describe, expect, it } from "vitest";
import { saveAttendance } from "@/lib/attendance";
import {
  approveRequest,
  attendanceConflicts,
  cancelRequest,
  countLeaveDays,
  denyRequest,
  fileRequest,
  getBalance,
  setCredits,
} from "@/lib/leave";
import { get } from "@/lib/db-core";
import { addHoliday, fixture, TODAY, type Fixture } from "./helpers";

const MON_FRI = [1, 2, 3, 4, 5];
const MON_SAT = [1, 2, 3, 4, 5, 6];
const none = new Set<string>();

describe("3. days in a leave request", () => {
  it("counts Friday to Monday as 2 on Monday-to-Friday and 3 on Monday-to-Saturday", () => {
    expect(countLeaveDays("2026-07-10", "2026-07-13", MON_FRI, none)).toBe(2);
    expect(countLeaveDays("2026-07-10", "2026-07-13", MON_SAT, none)).toBe(3);
  });
  it("does not count a holiday inside the range", () => {
    expect(countLeaveDays("2026-07-06", "2026-07-10", MON_FRI, new Set(["2026-07-08"]))).toBe(4);
  });
  it("rejects a weekend-only request", () => {
    const f = fixture();
    const id = f.addEmployee();
    expect(countLeaveDays("2026-07-11", "2026-07-12", MON_FRI, none)).toBe(0);
    expect(() => fileRequest(f.db, { employee_id: id, leave_type_id: f.vacation, date_from: "2026-07-11", date_to: "2026-07-12", reason: "x" })).toThrow(/0 days/);
  });
});

describe("leave requests and balances", () => {
  let f: Fixture;
  let emp: number;
  const file = (from: string, to: string, type?: number, employee?: number) =>
    fileRequest(f.db, { employee_id: employee ?? emp, leave_type_id: type ?? f.vacation, date_from: from, date_to: to, reason: "Test" });
  const remaining = (type?: number, year = 2026) => getBalance(f.db, emp, type ?? f.vacation, year).remaining;

  beforeEach(() => {
    f = fixture();
    emp = f.addEmployee();
  });

  it("4. filing does not change the balance; approving deducts", () => {
    const id = file("2026-07-20", "2026-07-22");
    expect(get<{ days: number; status: string }>(f.db, "SELECT days, status FROM leave_requests WHERE id = ?", id)).toEqual({ days: 3, status: "pending" });
    expect(remaining()).toBe(15);
    approveRequest(f.db, id);
    expect(getBalance(f.db, emp, f.vacation, 2026)).toEqual({ credits: 15, used: 3, remaining: 12 });
    expect(remaining(f.sick)).toBe(15);
  });

  it("4. denying changes nothing; cancelling an approved request returns the days", () => {
    const denied = file("2026-07-20", "2026-07-22");
    denyRequest(f.db, denied, "Busy week");
    expect(remaining()).toBe(15);
    const approved = file("2026-07-27", "2026-07-28");
    approveRequest(f.db, approved);
    expect(remaining()).toBe(13);
    cancelRequest(f.db, approved);
    expect(remaining()).toBe(15);
    expect(get<{ status: string }>(f.db, "SELECT status FROM leave_requests WHERE id = ?", approved)?.status).toBe("cancelled");
  });

  it("4. respects a credits override", () => {
    setCredits(f.db, emp, f.vacation, 2026, 20);
    approveRequest(f.db, file("2026-07-20", "2026-07-21"));
    expect(getBalance(f.db, emp, f.vacation, 2026)).toEqual({ credits: 20, used: 2, remaining: 18 });
    expect(remaining(f.vacation, 2027)).toBe(15);
    setCredits(f.db, emp, f.vacation, 2026, null);
    expect(remaining()).toBe(13);
  });

  it("4. splits a request spanning New Year across the two years", () => {
    // Tue 29 Dec 2026 to Tue 5 Jan 2027, with 30, 31 Dec and 1 Jan as holidays.
    for (const d of ["2026-12-30", "2026-12-31", "2027-01-01"]) addHoliday(f.db, d);
    const id = file("2026-12-29", "2027-01-05");
    expect(get<{ days: number }>(f.db, "SELECT days FROM leave_requests WHERE id = ?", id)?.days).toBe(3);
    approveRequest(f.db, id);
    expect(getBalance(f.db, emp, f.vacation, 2026).used).toBe(1);
    expect(getBalance(f.db, emp, f.vacation, 2027).used).toBe(2);
  });

  it("5. rejects approval beyond the balance, stating the balance and the days requested", () => {
    setCredits(f.db, emp, f.vacation, 2026, 2);
    const id = file("2026-07-20", "2026-07-22");
    expect(() => approveRequest(f.db, id)).toThrow(/2 days? left.*3 requested/);
    expect(get<{ status: string }>(f.db, "SELECT status FROM leave_requests WHERE id = ?", id)?.status).toBe("pending");
    expect(remaining()).toBe(2);
  });

  it("5. never rejects Leave without pay for balance", () => {
    const id = file("2026-07-20", "2026-09-30", f.unpaid);
    expect(() => approveRequest(f.db, id)).not.toThrow();
    expect(getBalance(f.db, emp, f.unpaid, 2026)).toEqual({ credits: null, used: 53, remaining: null });
  });

  it("6. rejects a request overlapping a pending or approved one, but not a denied or cancelled one", () => {
    const first = file("2026-07-20", "2026-07-22");
    expect(() => file("2026-07-22", "2026-07-24", f.sick)).toThrow(/overlap/i);
    approveRequest(f.db, first);
    expect(() => file("2026-07-17", "2026-07-20")).toThrow(/overlap/i);
    cancelRequest(f.db, first);
    expect(() => file("2026-07-22", "2026-07-24")).not.toThrow();
    const other = f.addEmployee();
    expect(() => file("2026-07-22", "2026-07-24", f.vacation, other)).not.toThrow();
  });

  it("allows only pending to approved or denied, and approved to cancelled", () => {
    const id = file("2026-07-20", "2026-07-21");
    expect(() => cancelRequest(f.db, id)).toThrow(/approved/);
    denyRequest(f.db, id, null);
    expect(() => approveRequest(f.db, id)).toThrow(/pending/);
    expect(() => denyRequest(f.db, id, null)).toThrow(/pending/);
    expect(() => cancelRequest(f.db, id)).toThrow(/approved/);
  });

  it("lists dates that already have attendance as a warning before approval", () => {
    saveAttendance(f.db, { employee_id: emp, date: "2026-07-14", time_in: "09:00", time_out: "18:00", note: null }, { today: TODAY });
    const id = file("2026-07-13", "2026-07-15");
    expect(attendanceConflicts(f.db, id)).toEqual(["2026-07-14"]);
    approveRequest(f.db, id);
    expect(remaining()).toBe(12); // still counts against the balance
  });

  it("9. rejects leave dated outside employment", () => {
    const gone = f.addEmployee({ separated: "2026-07-07" });
    expect(() => file("2026-07-08", "2026-07-09", f.vacation, gone)).toThrow(/separation/);
    expect(() => file("2026-07-06", "2026-07-07", f.vacation, gone)).not.toThrow();
    expect(() => file("2024-12-30", "2024-12-31")).toThrow(/hired/);
  });

  it("rejects an inactive leave type and reversed dates", () => {
    f.db.exec(`UPDATE leave_types SET active = 0 WHERE id = ${f.sick}`);
    expect(() => file("2026-07-20", "2026-07-21", f.sick)).toThrow(/no longer in use/);
    expect(() => file("2026-07-22", "2026-07-21")).toThrow(/before/);
  });
});
