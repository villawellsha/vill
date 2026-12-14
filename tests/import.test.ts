import { beforeEach, describe, expect, it } from "vitest";
import { parseCsv } from "@/lib/csv";
import { all, get } from "@/lib/db-core";
import { commitImport, parseFlexibleDate, parseFlexibleTime, previewImport } from "@/lib/import";
import { fixture, TODAY, type Fixture } from "./helpers";

describe("7. attendance CSV import", () => {
  let f: Fixture;
  beforeEach(async () => {
    f = await fixture();
    await f.addEmployee({ no: "E001" });
    await f.addEmployee({ no: "E002", separated: "2026-07-07" });
  });

  it("parses both date formats and both time formats", async () => {
    expect(parseFlexibleDate("2026-07-08")).toBe("2026-07-08");
    expect(parseFlexibleDate("07/08/2026")).toBe("2026-07-08");
    expect(parseFlexibleDate("7/8/2026")).toBe("2026-07-08");
    expect(parseFlexibleDate("2026-02-30")).toBeNull();
    expect(parseFlexibleDate("13/01/2026")).toBeNull();
    expect(parseFlexibleTime("09:05")).toBe("09:05");
    expect(parseFlexibleTime("9:05")).toBe("09:05");
    expect(parseFlexibleTime("9:05 AM")).toBe("09:05");
    expect(parseFlexibleTime("6:30 pm")).toBe("18:30");
    expect(parseFlexibleTime("12:15 AM")).toBe("00:15");
    expect(parseFlexibleTime("12:15 PM")).toBe("12:15");
    expect(parseFlexibleTime("25:00")).toBeNull();
    expect(parseFlexibleTime("13:00 PM")).toBeNull();
  });

  it("handles Excel files: byte-order mark, CRLF, quoted fields, blank trailing lines", async () => {
    const rows = parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n\r\n');
    expect(rows.map((r) => r.cells)).toEqual([["a", "b"], ["x, y", 'say "hi"']]);
    expect(rows[1].line).toBe(2);
  });

  it("reports bad rows with their line numbers and reasons", async () => {
    const csv = [
      "employee_no,date,time_in,time_out,remarks",
      "E001,2026-07-06,09:00,18:00,ok",
      "E999,2026-07-06,09:00,18:00,",
      "E001,06-07-2026,09:00,18:00,",
      "E001,2026-07-07,9am,18:00,",
      "E001,2026-07-20,09:00,18:00,",
      "E001,2026-07-08,10:00,09:00,",
      "E002,2026-07-08,09:00,18:00,",
      "E001,07/09/2026,8:55 AM,,",
    ].join("\r\n");
    const preview = await previewImport(f.db, csv, TODAY);
    expect(preview.adds).toBe(2);
    expect(preview.updates).toBe(0);
    expect(preview.rejected.map((r) => r.line)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(preview.rejected[0].reason).toMatch(/unknown employee number/i);
    expect(preview.rejected[1].reason).toMatch(/date/i);
    expect(preview.rejected[2].reason).toMatch(/time/i);
    expect(preview.rejected[3].reason).toMatch(/future/i);
    expect(preview.rejected[4].reason).toMatch(/time-out/i);
    expect(preview.rejected[5].reason).toMatch(/employment/i);
  });

  it("rejects a file without the required header", async () => {
    await expect(previewImport(f.db, "E001,2026-07-06,09:00,18:00", TODAY)).rejects.toThrow(/header/i);
  });

  it("changes nothing when the same file is imported twice", async () => {
    const csv = "employee_no,date,time_in,time_out\nE001,2026-07-06,09:10,18:00\nE001,2026-07-07,09:00,17:00\n";
    expect(await commitImport(f.db, csv, TODAY)).toMatchObject({ adds: 2, updates: 0 });
    const before = await all(f.db, "SELECT employee_id, date, time_in, time_out, late_mins, undertime_mins, source FROM attendance ORDER BY date");
    expect(before).toEqual([
      { employee_id: 1, date: "2026-07-06", time_in: "09:10", time_out: "18:00", late_mins: 10, undertime_mins: 0, source: "csv" },
      { employee_id: 1, date: "2026-07-07", time_in: "09:00", time_out: "17:00", late_mins: 0, undertime_mins: 60, source: "csv" },
    ]);
    expect(await previewImport(f.db, csv, TODAY)).toMatchObject({ adds: 0, updates: 2 });
    await commitImport(f.db, csv, TODAY);
    expect(await all(f.db, "SELECT employee_id, date, time_in, time_out, late_mins, undertime_mins, source FROM attendance ORDER BY date")).toEqual(before);
  });

  it("keeps the last row when an employee and date appear twice in one file", async () => {
    const csv = "employee_no,date,time_in,time_out\nE001,2026-07-06,09:10,18:00\nE001,07/06/2026,09:30,\n";
    expect(await commitImport(f.db, csv, TODAY)).toMatchObject({ adds: 1, updates: 0, duplicates: 1 });
    expect(await get(f.db, "SELECT time_in, time_out, late_mins, undertime_mins FROM attendance")).toEqual({ time_in: "09:30", time_out: null, late_mins: 30, undertime_mins: null });
  });

  it("imports 5,000 rows quickly", async () => {
    const ids: number[] = [];
    for (let i = 0; i < 50; i++) ids.push(await f.addEmployee({ no: `B${i}`, schedule: f.early, hired: "2025-01-01" }));
    expect(ids).toHaveLength(50);
    const lines = ["employee_no,date,time_in,time_out"];
    for (let i = 0; i < 50; i++) for (let d = 0; d < 100; d++) {
      const date = new Date(Date.UTC(2026, 2, 1 + d)).toISOString().slice(0, 10);
      lines.push(`B${i},${date},07:0${d % 10},16:00`);
    }
    const started = Date.now();
    expect((await commitImport(f.db, lines.join("\n"), TODAY)).adds).toBe(5000);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
