import { describe, expect, it } from "vitest";
import { freshDb, metricId } from "./helpers";
import { addWeeks, assertMonday, isMonday, manilaDate, mondayOf, monthOfWeek, weekOfInstant, weekRangeLabel, weeksEndingAt } from "@/lib/kpi/weeks";

describe("weeks", () => {
  it("maps any date to the Monday that starts its week", () => {
    expect(mondayOf("2026-12-07")).toBe("2026-12-07"); // Monday
    expect(mondayOf("2026-12-09")).toBe("2026-12-07"); // Wednesday
    expect(mondayOf("2026-12-13")).toBe("2026-12-07"); // Sunday belongs to the week that began on Monday
    expect(mondayOf("2026-12-14")).toBe("2026-12-14");
  });

  it("uses Manila time around midnight", () => {
    // Sunday 23:59:59 in Manila is 15:59:59 UTC.
    expect(manilaDate(new Date("2026-12-13T15:59:59Z"))).toBe("2026-12-13");
    expect(weekOfInstant(new Date("2026-12-13T15:59:59Z"))).toBe("2026-12-07");
    // One second later it is Monday in Manila, though still Sunday in UTC.
    expect(manilaDate(new Date("2026-12-13T16:00:00Z"))).toBe("2026-12-14");
    expect(weekOfInstant(new Date("2026-12-13T16:00:00Z"))).toBe("2026-12-14");
    // Monday 00:30 Manila.
    expect(weekOfInstant(new Date("2026-12-06T16:30:00Z"))).toBe("2026-12-07");
  });

  it("crosses a year boundary", () => {
    expect(mondayOf("2027-01-01")).toBe("2026-12-28"); // Friday
    expect(mondayOf("2027-01-03")).toBe("2026-12-28"); // Sunday
    expect(mondayOf("2027-01-04")).toBe("2027-01-04");
    expect(mondayOf("2026-01-01")).toBe("2025-12-29"); // Thursday
    // 31 Dec 2025 16:30 UTC is already 1 Jan 2026 in Manila.
    expect(weekOfInstant(new Date("2025-12-31T16:30:00Z"))).toBe("2025-12-29");
    expect(addWeeks("2026-12-28", 1)).toBe("2027-01-04");
    expect(addWeeks("2027-01-04", -1)).toBe("2026-12-28");
    // A week belongs to the month its Monday falls in.
    expect(monthOfWeek("2026-12-28")).toBe("2026-12");
  });

  it("lists consecutive weeks ending at a week", () => {
    expect(weeksEndingAt("2027-01-04", 3)).toEqual(["2026-12-21", "2026-12-28", "2027-01-04"]);
  });

  it("labels a week by its days", () => {
    expect(weekRangeLabel("2026-12-07")).toBe("7–13 December 2026");
    expect(weekRangeLabel("2026-11-30")).toBe("30 November – 6 December 2026");
    expect(weekRangeLabel("2026-12-28")).toBe("28 December 2026 – 3 January 2027");
  });

  it("rejects a week_start that is not a Monday", () => {
    expect(isMonday("2026-12-07")).toBe(true);
    expect(isMonday("2026-12-08")).toBe(false);
    expect(isMonday("2026-02-30")).toBe(false);
    expect(isMonday("not a date")).toBe(false);
    expect(() => assertMonday("2026-12-08")).toThrow(/Monday/);
    expect(() => assertMonday("2026-12-07")).not.toThrow();
  });

  it("the database refuses a non-Monday week_start too", async () => {
    const db = await freshDb();
    const id = await metricId(db, "revenue");
    await expect(db.run("insert into entries (metric_id, week_start, value, source) values ($1, '2026-12-08', 1, 'manual')", [id])).rejects.toThrow();
    await expect(db.run("insert into entries (metric_id, week_start, value, source) values ($1, '2026-02-30', 1, 'manual')", [id])).rejects.toThrow();
    await expect(db.run("insert into notes (week_start, text) values ('2026-12-08', 'x')")).rejects.toThrow();
    await expect(db.run("insert into targets_override (metric_id, week_start, target) values ($1, '2026-12-08', 1)", [id])).rejects.toThrow();
    await expect(db.run("insert into entries (metric_id, week_start, value, source) values ($1, '2026-12-07', 1, 'manual')", [id])).resolves.toEqual({ rowCount: 1 });
  });
});
