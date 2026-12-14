import { parseCsv, toCsv } from "./csv";
import { RuleError, writeTx, type Db } from "./db-core";
import { formatValue, parseEntry } from "./kpi/format";
import type { Dataset, Unit } from "./kpi/types";
import { isDate, isMonday, mondayOf } from "./kpi/weeks";

const pad = (n: number | string) => String(n).padStart(2, "0");

/** Accepts YYYY-MM-DD or MM/DD/YYYY. Returns YYYY-MM-DD, or null. */
export function parseFlexibleDate(input: string): string | null {
  const s = input.trim();
  let out: string | null = null;
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) out = `${us[3]}-${pad(us[1])}-${pad(us[2])}`;
  else if (/^\d{4}-\d{2}-\d{2}$/.test(s)) out = s;
  return out && isDate(out) ? out : null;
}

export type ImportRow = { line: number; metric_id: number; key: string; week: string; value: number };

export type ImportPreview = {
  /** Data rows read from the file (not counting the header). */
  total: number;
  /** Rows for a metric and week that has no value yet. */
  fresh: number;
  /** Rows that will replace a different stored value. */
  replaced: { line: number; key: string; name: string; week: string; old: number; new: number; oldText: string; newText: string }[];
  /** Rows identical to what is already stored: nothing to do. */
  identical: number;
  /** Earlier rows overridden by a later row for the same metric and week. */
  duplicates: { line: number; key: string; week: string; usedLine: number }[];
  rejected: { line: number; reason: string }[];
};

const REQUIRED = ["week_start", "metric_key", "value"] as const;
export const CSV_HEADER = REQUIRED.join(",");

async function analyse(db: Db, text: string, currentWeek: string): Promise<{ preview: ImportPreview; writes: ImportRow[] }> {
  const records = parseCsv(text);
  const header = records[0]?.cells.map((c) => c.toLowerCase().replace(/\s+/g, "_")) ?? [];
  const column = Object.fromEntries(REQUIRED.map((name) => [name, header.indexOf(name)])) as Record<(typeof REQUIRED)[number], number>;
  const missing = REQUIRED.filter((name) => column[name] === -1);
  if (missing.length > 0) {
    throw new RuleError(`The first row must be the header ${CSV_HEADER}. Missing: ${missing.join(", ")}.`);
  }

  const metrics = new Map(
    (await db.all<{ id: number; key: string; name: string; unit: Unit; kind: string; active: boolean }>("select id, key, name, unit, kind, active from metrics")).map((m) => [m.key, m]),
  );

  const rejected: ImportPreview["rejected"] = [];
  const duplicates: ImportPreview["duplicates"] = [];
  const valid = new Map<string, ImportRow>();

  for (const record of records.slice(1)) {
    const cell = (name: (typeof REQUIRED)[number]) => record.cells[column[name]] ?? "";
    const reject = (reason: string) => rejected.push({ line: record.line, reason });

    const key = cell("metric_key").toLowerCase();
    const metric = metrics.get(key);
    if (!metric) {
      reject(key ? `Unknown metric key "${cell("metric_key")}"` : "Missing metric key");
      continue;
    }
    if (metric.kind === "derived") {
      reject(`"${metric.key}" is a derived metric: it is calculated, not imported`);
      continue;
    }
    if (!metric.active) {
      reject(`"${metric.key}" is archived`);
      continue;
    }
    const week = parseFlexibleDate(cell("week_start"));
    if (!week) {
      reject(`Bad date "${cell("week_start")}" (use YYYY-MM-DD or MM/DD/YYYY)`);
      continue;
    }
    if (!isMonday(week)) {
      reject(`${week} is not a Monday; that week starts on Monday ${mondayOf(week)}`);
      continue;
    }
    if (week > currentWeek) {
      reject(`Week ${week} is in the future`);
      continue;
    }
    const raw = cell("value");
    const value = parseEntry(raw);
    if (value === null) {
      reject("Value is empty");
      continue;
    }
    if (value === "invalid") {
      const negative = parseEntry(raw.replace(/-/, ""));
      reject(/^\s*[₱]?\s*-/.test(raw) && typeof negative === "number" ? `Value "${raw}" is negative` : `Value "${raw}" is not a number`);
      continue;
    }
    const id = `${metric.id}|${week}`;
    const earlier = valid.get(id);
    // The last row for a metric and week wins.
    if (earlier) duplicates.push({ line: earlier.line, key: metric.key, week, usedLine: record.line });
    valid.set(id, { line: record.line, metric_id: metric.id, key: metric.key, week, value });
  }
  // A row overridden twice points at the row finally used.
  for (const d of duplicates) d.usedLine = valid.get(`${metrics.get(d.key)!.id}|${d.week}`)!.line;

  const rows = [...valid.values()];
  const stored = new Map<string, number>();
  if (rows.length > 0) {
    const weeks = rows.map((r) => r.week).sort();
    for (const r of await db.all<{ metric_id: number; week_start: string; value: number }>(
      "select metric_id, week_start, value from entries where week_start between $1 and $2",
      [weeks[0], weeks[weeks.length - 1]],
    )) {
      stored.set(`${r.metric_id}|${r.week_start}`, Number(r.value));
    }
  }

  const preview: ImportPreview = { total: Math.max(0, records.length - 1), fresh: 0, replaced: [], identical: 0, duplicates, rejected };
  const writes: ImportRow[] = [];
  for (const row of rows) {
    const old = stored.get(`${row.metric_id}|${row.week}`);
    if (old === undefined) {
      preview.fresh++;
      writes.push(row);
    } else if (old === row.value) {
      preview.identical++;
    } else {
      const metric = metrics.get(row.key)!;
      preview.replaced.push({ line: row.line, key: row.key, name: metric.name, week: row.week, old, new: row.value, oldText: formatValue(metric.unit, old), newText: formatValue(metric.unit, row.value) });
      writes.push(row);
    }
  }
  return { preview, writes };
}

/** Reads the file and works out what would happen, without saving anything. */
export async function previewImport(db: Db, text: string, currentWeek: string): Promise<ImportPreview> {
  return (await analyse(db, text, currentWeek)).preview;
}

/**
 * Saves every valid row in one transaction. A row for a metric and week that
 * already has a value replaces it; it is never added to it. Rows identical to
 * what is stored are left untouched, so importing a file twice changes nothing.
 */
export async function commitImport(db: Db, text: string, currentWeek: string): Promise<ImportPreview> {
  return writeTx(db, async (t) => {
    const { preview, writes } = await analyse(t, text, currentWeek);
    for (const row of writes) {
      await t.run(
        `insert into entries (metric_id, week_start, value, source) values ($1, $2, $3, 'csv')
         on conflict (metric_id, week_start) do update set value = excluded.value, source = 'csv', updated_at = now()`,
        [row.metric_id, row.week, row.value],
      );
    }
    return preview;
  });
}

/**
 * The header and one row per entered metric for `week`, with the value left
 * empty: an untouched row is rejected as empty rather than imported as an
 * invented number.
 */
export function templateCsv(ds: Dataset, week: string): string {
  const rows = ds.metrics.filter((m) => m.active && m.kind === "entered").map((m) => [week, m.key, ""]);
  return toCsv([[...REQUIRED], ...rows]);
}
