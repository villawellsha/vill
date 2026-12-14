import { describe, expect, it } from "vitest";
import { commitImport, previewImport, templateCsv } from "@/lib/import";
import { loadDataset } from "@/lib/kpi/series";
import { freshDb, put } from "./helpers";

const NOW = "2026-12-14";
const W = "2026-12-07";

const dump = async (db: Awaited<ReturnType<typeof freshDb>>) =>
  db.all<{ key: string; week_start: string; value: number; source: string }>(
    "select m.key, e.week_start, e.value, e.source from entries e join metrics m on m.id = e.metric_id order by m.key, e.week_start",
  );

const FILE = ["week_start,metric_key,value", `${W},revenue,64300`, `${W},enquiries,40`, "2026-11-30,revenue,61000"].join("\n");

describe("CSV import", () => {
  it("previews without saving", async () => {
    const db = await freshDb();
    const preview = await previewImport(db, FILE, NOW);
    expect(preview).toMatchObject({ total: 3, fresh: 3, identical: 0, replaced: [], rejected: [], duplicates: [] });
    expect(await dump(db)).toEqual([]);
  });

  it("importing the same file twice leaves identical data", async () => {
    const db = await freshDb();
    const first = await commitImport(db, FILE, NOW);
    expect(first).toMatchObject({ fresh: 3, identical: 0 });
    const afterFirst = await dump(db);
    const stamps = await db.all("select id, updated_at::text from entries order by id");
    expect(afterFirst).toHaveLength(3);
    const again = await previewImport(db, FILE, NOW);
    expect(again).toMatchObject({ total: 3, fresh: 0, identical: 3, replaced: [] });
    const second = await commitImport(db, FILE, NOW);
    expect(second).toMatchObject({ fresh: 0, identical: 3, replaced: [] });
    expect(await dump(db)).toEqual(afterFirst);
    // Nothing was touched at all: same rows, same timestamps.
    expect(await db.all("select id, updated_at::text from entries order by id")).toEqual(stamps);
  });

  it("a replaced value is replaced, not added, and the preview shows old and new", async () => {
    const db = await freshDb();
    await put(db, "revenue", W, 60000);
    const text = `week_start,metric_key,value\n${W},revenue,64300\n`;
    const preview = await previewImport(db, text, NOW);
    expect(preview.replaced).toEqual([{ line: 2, key: "revenue", name: "Booking revenue", week: W, old: 60000, new: 64300, oldText: "₱60,000", newText: "₱64,300" }]);
    expect(preview).toMatchObject({ fresh: 0, identical: 0 });
    await commitImport(db, text, NOW);
    expect(await dump(db)).toEqual([{ key: "revenue", week_start: W, value: 64300, source: "csv" }]); // not 124,300
  });

  it("reports each rejection reason with its line number", async () => {
    const db = await freshDb();
    const text = [
      "week_start,metric_key,value", // 1
      `${W},revenue,64300`, // 2 ok
      `${W},bookings,8`, // 3 unknown key
      `${W},gross_margin_pct,70`, // 4 derived
      "2026-12-09,revenue,100", // 5 not a Monday
      "2026-12-21,revenue,100", // 6 future
      `${W},enquiries,many`, // 7 not a number
      `${W},cancellations,-1`, // 8 negative
      `13/40/2026,revenue,100`, // 9 bad date
      `${W},confirmed,`, // 10 empty
      `${W},reservations`, // 11 too few columns: empty value
    ].join("\n");
    const preview = await previewImport(db, text, NOW);
    expect(preview.rejected).toEqual([
      { line: 3, reason: 'Unknown metric key "bookings"' },
      { line: 4, reason: '"gross_margin_pct" is a derived metric: it is calculated, not imported' },
      { line: 5, reason: "2026-12-09 is not a Monday; that week starts on Monday 2026-12-07" },
      { line: 6, reason: "Week 2026-12-21 is in the future" },
      { line: 7, reason: 'Value "many" is not a number' },
      { line: 8, reason: 'Value "-1" is negative' },
      { line: 9, reason: 'Bad date "13/40/2026" (use YYYY-MM-DD or MM/DD/YYYY)' },
      { line: 10, reason: "Value is empty" },
      { line: 11, reason: "Value is empty" },
    ]);
    expect(preview).toMatchObject({ total: 10, fresh: 1 });
    // Confirming saves the valid row and nothing else.
    await commitImport(db, text, NOW);
    expect(await dump(db)).toEqual([{ key: "revenue", week_start: W, value: 64300, source: "csv" }]);
  });

  it("derived metrics cannot be written through the import", async () => {
    const db = await freshDb();
    const text = ["week_start,metric_key,value", `${W},gross_margin_pct,70`, `${W},conversion_pct,22.5`, `${W},avg_booking_value,8000`].join("\n");
    const result = await commitImport(db, text, NOW);
    expect(result.rejected).toHaveLength(3);
    expect(await dump(db)).toEqual([]);
  });

  it("when a metric and week appear twice the last row wins, and the preview says so", async () => {
    const db = await freshDb();
    const text = ["week_start,metric_key,value", `${W},revenue,100`, `${W},enquiries,40`, `${W},revenue,200`].join("\n");
    const preview = await previewImport(db, text, NOW);
    expect(preview.duplicates).toEqual([{ line: 2, key: "revenue", week: W, usedLine: 4 }]);
    expect(preview).toMatchObject({ total: 3, fresh: 2 });
    await commitImport(db, text, NOW);
    expect((await dump(db)).find((e) => e.key === "revenue")!.value).toBe(200);
  });

  it("reads files saved from Excel", async () => {
    const db = await freshDb();
    const text = '﻿Week_Start,Metric_Key,Value\r\n12/07/2026,revenue,"₱64,300"\r\n12/7/2026,weekend_slots_pct,92.5%\r\n"2026-12-07","enquiries","1,040"\r\n\r\n\r\n';
    const preview = await previewImport(db, text, NOW);
    expect(preview.rejected).toEqual([]);
    expect(preview.total).toBe(3);
    await commitImport(db, text, NOW);
    expect(await dump(db)).toEqual([
      { key: "enquiries", week_start: W, value: 1040, source: "csv" },
      { key: "revenue", week_start: W, value: 64300, source: "csv" },
      { key: "weekend_slots_pct", week_start: W, value: 92.5, source: "csv" },
    ]);
  });

  it("columns may be in any order, but the header is required", async () => {
    const db = await freshDb();
    await commitImport(db, `value,week_start,metric_key\n5,${W},cancellations\n`, NOW);
    expect(await dump(db)).toEqual([{ key: "cancellations", week_start: W, value: 5, source: "csv" }]);
    await expect(previewImport(db, `${W},revenue,64300\n`, NOW)).rejects.toThrow(/header/);
    await expect(previewImport(db, "week_start,value\n", NOW)).rejects.toThrow(/metric_key/);
    await expect(previewImport(db, "", NOW)).rejects.toThrow(/header/);
  });

  it("saves everything or nothing", async () => {
    const db = await freshDb();
    await put(db, "revenue", W, 1);
    // Sabotage the second statement by making the metric derived between preview and write.
    const text = `week_start,metric_key,value\n${W},revenue,2\n${W},enquiries,3\n`;
    await db.run("create or replace function entries_no_derived() returns trigger language plpgsql as $f$ begin if new.value = 3 then raise exception 'boom'; end if; return new; end $f$");
    await expect(commitImport(db, text, NOW)).rejects.toThrow();
    expect(await dump(db)).toEqual([{ key: "revenue", week_start: W, value: 1, source: "manual" }]);
  });

  it("offers a template with one row per entered metric and no invented values", async () => {
    const db = await freshDb();
    const csv = templateCsv(await loadDataset(db), W);
    const lines = csv.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toBe("week_start,metric_key,value");
    expect(lines).toHaveLength(1 + 14);
    expect(lines[1]).toBe(`${W},revenue,`);
    expect(lines.some((l) => l.includes("gross_margin_pct"))).toBe(false);
    // Imported as it is, the template changes nothing: every row is rejected as empty.
    const preview = await previewImport(db, csv, NOW);
    expect(preview.fresh).toBe(0);
    expect(preview.rejected).toHaveLength(14);
  });
});
