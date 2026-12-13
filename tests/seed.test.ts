import { describe, expect, it } from "vitest";
import { all, get, openDatabase } from "@/lib/db-core";
import { seed } from "@/lib/seed";
import { addDays, dayOfWeek } from "@/lib/dates";

describe("seed", () => {
  for (const today of ["2026-12-13", "2026-12-31", "2027-01-02", "2026-04-09", "2026-07-15"]) {
    it(`loads the demo data relative to ${today}`, () => {
      const db = openDatabase(":memory:");
      seed(db, today);
      const count = (sql: string) => get<{ n: number }>(db, sql)!.n;
      expect(count("SELECT COUNT(*) n FROM employees")).toBe(12);
      expect(count("SELECT COUNT(*) n FROM employees WHERE employment_status = 'resigned'")).toBe(1);
      expect(count("SELECT COUNT(*) n FROM schedules")).toBe(2);
      expect(count("SELECT COUNT(*) n FROM leave_requests WHERE status = 'approved'")).toBe(3);
      expect(count("SELECT COUNT(*) n FROM leave_requests WHERE status = 'pending'")).toBe(2);
      expect(count("SELECT COUNT(*) n FROM leave_requests WHERE status = 'denied'")).toBe(1);
      expect(count("SELECT COUNT(*) n FROM leave_requests WHERE days < 1")).toBe(0);
      expect(count(`SELECT COUNT(*) n FROM leave_requests WHERE status = 'approved' AND date_from <= '${today}' AND date_to >= '${today}'`)).toBe(1);
      expect(count(`SELECT COUNT(*) n FROM employees WHERE substr(birth_date, 6, 2) = '${today.slice(5, 7)}'`)).toBeGreaterThanOrEqual(2);
      expect(count("SELECT COUNT(*) n FROM attendance WHERE time_out IS NULL")).toBe(1);
      expect(count("SELECT COUNT(*) n FROM attendance WHERE late_mins > 0")).toBeGreaterThan(0);
      expect(count("SELECT COUNT(*) n FROM attendance WHERE undertime_mins > 0")).toBeGreaterThan(0);
      expect(count(`SELECT COUNT(*) n FROM attendance WHERE date >= '${today}' OR date < '${addDays(today, -30)}'`)).toBe(0);
      expect(count("SELECT COUNT(*) n FROM attendance a JOIN holidays h ON h.date = a.date")).toBe(0);
      expect(count("SELECT COUNT(*) n FROM salary_history")).toBe(15);
      expect(count("SELECT COUNT(*) n FROM position_history")).toBe(14);
      // No attendance on a Sunday for anyone, and none on approved leave days.
      const dates = all<{ date: string }>(db, "SELECT DISTINCT date FROM attendance");
      expect(dates.every((d) => dayOfWeek(d.date) !== 0)).toBe(true);
      expect(count(`SELECT COUNT(*) n FROM attendance a JOIN leave_requests l ON l.employee_id = a.employee_id
                    AND l.status = 'approved' AND a.date BETWEEN l.date_from AND l.date_to`)).toBe(0);
    });
  }
});
