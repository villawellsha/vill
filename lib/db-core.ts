import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { defaultSort, METRIC_DEFS } from "./metric-defs";
import { SCHEMA } from "./schema";

export type Db = DatabaseSync;

/**
 * Opens a database file (or ":memory:"), makes sure the schema exists and that
 * the metric definitions are loaded. It never writes entries: see lib/seed.ts.
 */
export function openDatabase(file: string): Db {
  // Loaded through process.getBuiltinModule so bundlers leave it alone.
  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const db = new sqlite.DatabaseSync(file);
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
  loadMetricDefinitions(db);
  return db;
}

/** Inserts the starting metrics into an empty metrics table. */
export function loadMetricDefinitions(db: Db): void {
  const count = get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM metrics")?.n ?? 0;
  if (count > 0) return;
  transaction(db, () => {
    const insert = db.prepare(
      `INSERT INTO metrics (key, name, help, unit, direction, category, kind, aggregation, placement, target, alarm_weeks, sort, active, system)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    );
    METRIC_DEFS.forEach((m, i) => {
      insert.run(m.key, m.name, m.help, m.unit, m.direction, m.category, m.kind, m.aggregation, m.placement, m.target, m.alarm_weeks, defaultSort(m.key, i), m.system ? 1 : 0);
    });
  });
}

type Params = SQLInputValue[];

export function all<T>(db: Db, sql: string, ...params: Params): T[] {
  return db.prepare(sql).all(...params) as T[];
}

export function get<T>(db: Db, sql: string, ...params: Params): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}

export function run(db: Db, sql: string, ...params: Params): { id: number; changes: number } {
  const result = db.prepare(sql).run(...params);
  return { id: Number(result.lastInsertRowid), changes: Number(result.changes) };
}

/** Runs `fn` in one transaction; everything is rolled back if it throws. */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** A problem the person using the app can fix; its message is shown to them. */
export class RuleError extends Error {}
