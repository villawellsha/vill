import { describe, expect, it } from "vitest";
import { saveAttendance } from "@/lib/attendance";
import { DbError, get, run, RuleError, transaction } from "@/lib/db-core";
import { ensureSchema, openPglite, resetSchema, schemaName } from "@/lib/db-open";
import { approveRequest, attendanceConflicts, attendanceConflictsForOpen, balancesForAll, balancesForEmployee, fileRequest, listLeaveTypes, setCredits } from "@/lib/leave";
import { clearFailures, lockedMinutes, recordFailure } from "@/lib/lockout";
import { addHoliday, fixture, testDb, TODAY } from "./helpers";

const count = async (db: Parameters<typeof get>[0], table: string) => (await get<{ n: number }>(db, `SELECT COUNT(*)::int n FROM ${table}`))!.n;

describe("database layer", () => {
  it("creates its own schema and seeds on first boot only", async () => {
    const { db, close } = await openPglite(null, "hr");
    await ensureSchema(db, "hr", { seed: true, today: TODAY });
    expect(await count(db, "employees")).toBe(12);
    expect(await get(db, "SELECT table_schema FROM information_schema.tables WHERE table_name = 'employees'")).toEqual({ table_schema: "hr" });
    expect(await get(db, "SELECT COUNT(*)::int n FROM information_schema.tables WHERE table_schema = 'public'")).toEqual({ n: 0 });
    // A second boot changes nothing, even after the demo data has been edited.
    await run(db, "DELETE FROM attendance");
    await ensureSchema(db, "hr", { seed: true, today: TODAY });
    expect(await count(db, "attendance")).toBe(0);
    expect(await count(db, "employees")).toBe(12);
    // "db:empty": tables only, and the next boot does not seed it again.
    await resetSchema(db, "hr", { seed: false });
    await ensureSchema(db, "hr", { seed: true, today: TODAY });
    expect(await count(db, "employees")).toBe(0);
    expect(await count(db, "settings")).toBe(2);
    await close();
  });

  it("rolls back everything when a transaction throws, and reuses the outer transaction when nested", async () => {
    const db = await testDb();
    await expect(
      transaction(db, async (tx) => {
        await run(tx, "INSERT INTO departments (name) VALUES ('Kept?')");
        await transaction(tx, async (inner) => {
          await run(inner, "INSERT INTO positions (title) VALUES ('Kept?')");
        });
        throw new RuleError("stop");
      }),
    ).rejects.toThrow("stop");
    expect(await count(db, "departments")).toBe(0);
    expect(await count(db, "positions")).toBe(0);
  });

  it("reports a database failure by its code only", async () => {
    const db = await testDb();
    await run(db, "INSERT INTO departments (name) VALUES ('Sales')");
    const before = process.env.HRIS_DB_DEBUG;
    delete process.env.HRIS_DB_DEBUG;
    try {
      const error = await run(db, "INSERT INTO departments (name) VALUES ($1)", "Sales").catch((e: unknown) => e);
      expect(error).toBeInstanceOf(DbError);
      expect((error as DbError).message).toBe("Database error (23505)");
    } finally {
      process.env.HRIS_DB_DEBUG = before;
    }
  });

  it("refuses a schema name that is not the app's own", () => {
    const before = process.env.DB_SCHEMA;
    try {
      for (const bad of ["public", "pg_catalog", 'hr"; drop schema public', "HR"]) {
        process.env.DB_SCHEMA = bad;
        expect(() => schemaName()).toThrow(/DB_SCHEMA/);
      }
      delete process.env.DB_SCHEMA;
      expect(schemaName()).toBe("hr");
    } finally {
      if (before === undefined) delete process.env.DB_SCHEMA;
      else process.env.DB_SCHEMA = before;
    }
  });
});

describe("login lockout, kept in a table", () => {
  it("locks an address for 15 minutes after five failures and counts again afterwards", async () => {
    const db = await testDb();
    const now = 1_800_000_000_000;
    for (let i = 0; i < 4; i++) await recordFailure(db, "1.2.3.4", now);
    expect(await lockedMinutes(db, "1.2.3.4", now)).toBe(0);
    await recordFailure(db, "1.2.3.4", now);
    expect(await lockedMinutes(db, "1.2.3.4", now)).toBe(15);
    expect(await lockedMinutes(db, "1.2.3.4", now + 14 * 60_000 + 1)).toBe(1);
    expect(await lockedMinutes(db, "5.6.7.8", now)).toBe(0);
    // After the lock runs out, one more failure does not lock again.
    const later = now + 15 * 60_000;
    expect(await lockedMinutes(db, "1.2.3.4", later)).toBe(0);
    await recordFailure(db, "1.2.3.4", later);
    expect(await lockedMinutes(db, "1.2.3.4", later)).toBe(0);
    // A successful login clears the count.
    for (let i = 0; i < 4; i++) await recordFailure(db, "9.9.9.9", now);
    await clearFailures(db, "9.9.9.9");
    await recordFailure(db, "9.9.9.9", now);
    expect(await lockedMinutes(db, "9.9.9.9", now)).toBe(0);
  });
});

describe("whole-page lookups give the same answers as the single ones", () => {
  it("balances for everyone, and attendance conflicts for every open request", async () => {
    const f = await fixture();
    const a = await f.addEmployee();
    const b = await f.addEmployee({ schedule: f.early });
    for (const d of ["2026-12-30", "2026-12-31", "2027-01-01"]) await addHoliday(f.db, d);
    await setCredits(f.db, a, f.vacation, 2026, 20);
    await approveRequest(f.db, await fileRequest(f.db, { employee_id: a, leave_type_id: f.vacation, date_from: "2026-07-20", date_to: "2026-07-22", reason: "x" }));
    await approveRequest(f.db, await fileRequest(f.db, { employee_id: a, leave_type_id: f.vacation, date_from: "2026-12-29", date_to: "2027-01-05", reason: "x" }));
    await approveRequest(f.db, await fileRequest(f.db, { employee_id: b, leave_type_id: f.unpaid, date_from: "2026-12-28", date_to: "2027-01-04", reason: "x" }));
    await saveAttendance(f.db, { employee_id: b, date: "2026-07-14", time_in: "07:00", time_out: "16:00", note: null }, { today: TODAY });
    const pending = await fileRequest(f.db, { employee_id: b, leave_type_id: f.sick, date_from: "2026-07-13", date_to: "2026-07-15", reason: "x" });

    const types = await listLeaveTypes(f.db);
    for (const year of [2026, 2027]) {
      const everyone = await balancesForAll(f.db, year, types);
      for (const id of [a, b]) expect(everyone.get(id), `employee ${id}, ${year}`).toEqual(await balancesForEmployee(f.db, id, year, types));
    }
    const conflicts = await attendanceConflictsForOpen(f.db);
    expect(conflicts.get(pending)).toEqual(await attendanceConflicts(f.db, pending));
    expect(conflicts.get(pending)).toEqual(["2026-07-14"]);
    expect(conflicts.size).toBe(1);
  });
});
