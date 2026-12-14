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
import { get, run } from "@/lib/db-core";
import { addHoliday, fixture, TODAY, type Fixture } from "./helpers";

const MON_FRI = [1, 2, 3, 4, 5];
const MON_SAT = [1, 2, 3, 4, 5, 6];
const none = new Set<string>();

describe("3. days in a leave request", () => {
  it("counts Friday to Monday as 2 on Monday-to-Friday and 3 on Monday-to-Saturday", async () => {
    expect(countLeaveDays("2026-07-10", "2026-07-13", MON_FRI, none)).toBe(2);
    expect(countLeaveDays("2026-07-10", "2026-07-13", MON_SAT, none)).toBe(3);
  });
  it("does not count a holiday inside the range", async () => {
    expect(countLeaveDays("2026-07-06", "2026-07-10", MON_FRI, new Set(["2026-07-08"]))).toBe(4);
  });
  it("rejects a weekend-only request", async () => {
    const f = await fixture();
    const id = await f.addEmployee();
    expect(countLeaveDays("2026-07-11", "2026-07-12", MON_FRI, none)).toBe(0);
    await expect(fileRequest(f.db, { employee_id: id, leave_type_id: f.vacation, date_from: "2026-07-11", date_to: "2026-07-12", reason: "x" })).rejects.toThrow(/0 days/);
  });
});

describe("leave requests and balances", () => {
  let f: Fixture;
  let emp: number;
  const file = (from: string, to: string, type?: number, employee?: number) =>
    fileRequest(f.db, { employee_id: employee ?? emp, leave_type_id: type ?? f.vacation, date_from: from, date_to: to, reason: "Test" });
  const remaining = async (type?: number, year = 2026) => (await getBalance(f.db, emp, type ?? f.vacation, year)).remaining;

  beforeEach(async () => {
    f = await fixture();
    emp = await f.addEmployee();
  });

  it("4. filing does not change the balance; approving deducts", async () => {
    const id = await file("2026-07-20", "2026-07-22");
    expect(await get<{ days: number; status: string }>(f.db, "SELECT days, status FROM leave_requests WHERE id = $1", id)).toEqual({ days: 3, status: "pending" });
    expect(await remaining()).toBe(15);
    await approveRequest(f.db, id);
    expect(await getBalance(f.db, emp, f.vacation, 2026)).toEqual({ credits: 15, used: 3, remaining: 12 });
    expect(await remaining(f.sick)).toBe(15);
  });

  it("4. denying changes nothing; cancelling an approved request returns the days", async () => {
    const denied = await file("2026-07-20", "2026-07-22");
    await denyRequest(f.db, denied, "Busy week");
    expect(await remaining()).toBe(15);
    const approved = await file("2026-07-27", "2026-07-28");
    await approveRequest(f.db, approved);
    expect(await remaining()).toBe(13);
    await cancelRequest(f.db, approved);
    expect(await remaining()).toBe(15);
    expect((await get<{ status: string }>(f.db, "SELECT status FROM leave_requests WHERE id = $1", approved))?.status).toBe("cancelled");
  });

  it("4. respects a credits override", async () => {
    await setCredits(f.db, emp, f.vacation, 2026, 20);
    await approveRequest(f.db, (await file("2026-07-20", "2026-07-21")));
    expect(await getBalance(f.db, emp, f.vacation, 2026)).toEqual({ credits: 20, used: 2, remaining: 18 });
    expect(await remaining(f.vacation, 2027)).toBe(15);
    await setCredits(f.db, emp, f.vacation, 2026, null);
    expect(await remaining()).toBe(13);
  });

  it("4. splits a request spanning New Year across the two years", async () => {
    // Tue 29 Dec 2026 to Tue 5 Jan 2027, with 30, 31 Dec and 1 Jan as holidays.
    for (const d of ["2026-12-30", "2026-12-31", "2027-01-01"]) await addHoliday(f.db, d);
    const id = await file("2026-12-29", "2027-01-05");
    expect((await get<{ days: number }>(f.db, "SELECT days FROM leave_requests WHERE id = $1", id))?.days).toBe(3);
    await approveRequest(f.db, id);
    expect((await getBalance(f.db, emp, f.vacation, 2026)).used).toBe(1);
    expect((await getBalance(f.db, emp, f.vacation, 2027)).used).toBe(2);
  });

  it("5. rejects approval beyond the balance, stating the balance and the days requested", async () => {
    await setCredits(f.db, emp, f.vacation, 2026, 2);
    const id = await file("2026-07-20", "2026-07-22");
    await expect(approveRequest(f.db, id)).rejects.toThrow(/2 days? left.*3 requested/);
    expect((await get<{ status: string }>(f.db, "SELECT status FROM leave_requests WHERE id = $1", id))?.status).toBe("pending");
    expect(await remaining()).toBe(2);
  });

  it("5. never rejects Leave without pay for balance", async () => {
    const id = await file("2026-07-20", "2026-09-30", f.unpaid);
    await expect(approveRequest(f.db, id)).resolves.not.toThrow();
    expect(await getBalance(f.db, emp, f.unpaid, 2026)).toEqual({ credits: null, used: 53, remaining: null });
  });

  it("6. rejects a request overlapping a pending or approved one, but not a denied or cancelled one", async () => {
    const first = await file("2026-07-20", "2026-07-22");
    await expect(file("2026-07-22", "2026-07-24", f.sick)).rejects.toThrow(/overlap/i);
    await approveRequest(f.db, first);
    await expect(file("2026-07-17", "2026-07-20")).rejects.toThrow(/overlap/i);
    await cancelRequest(f.db, first);
    await expect(file("2026-07-22", "2026-07-24")).resolves.not.toThrow();
    const other = await f.addEmployee();
    await expect(file("2026-07-22", "2026-07-24", f.vacation, other)).resolves.not.toThrow();
  });

  it("allows only pending to approved or denied, and approved to cancelled", async () => {
    const id = await file("2026-07-20", "2026-07-21");
    await expect(cancelRequest(f.db, id)).rejects.toThrow(/approved/);
    await denyRequest(f.db, id, null);
    await expect(approveRequest(f.db, id)).rejects.toThrow(/pending/);
    await expect(denyRequest(f.db, id, null)).rejects.toThrow(/pending/);
    await expect(cancelRequest(f.db, id)).rejects.toThrow(/approved/);
  });

  it("lists dates that already have attendance as a warning before approval", async () => {
    await saveAttendance(f.db, { employee_id: emp, date: "2026-07-14", time_in: "09:00", time_out: "18:00", note: null }, { today: TODAY });
    const id = await file("2026-07-13", "2026-07-15");
    expect(await attendanceConflicts(f.db, id)).toEqual(["2026-07-14"]);
    await approveRequest(f.db, id);
    expect(await remaining()).toBe(12); // still counts against the balance
  });

  it("9. rejects leave dated outside employment", async () => {
    const gone = await f.addEmployee({ separated: "2026-07-07" });
    await expect(file("2026-07-08", "2026-07-09", f.vacation, gone)).rejects.toThrow(/separation/);
    await expect(file("2026-07-06", "2026-07-07", f.vacation, gone)).resolves.not.toThrow();
    await expect(file("2024-12-30", "2024-12-31")).rejects.toThrow(/hired/);
  });

  it("rejects an inactive leave type and reversed dates", async () => {
    await run(f.db, `UPDATE leave_types SET active = 0 WHERE id = ${f.sick}`);
    await expect(file("2026-07-20", "2026-07-21", f.sick)).rejects.toThrow(/no longer in use/);
    await expect(file("2026-07-22", "2026-07-21")).rejects.toThrow(/before/);
  });
});
