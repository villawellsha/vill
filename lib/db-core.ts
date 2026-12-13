import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { BASE_SETTINGS, SCHEMA } from "./schema";

export type Db = DatabaseSync;

/** Opens a database file (or ":memory:") and makes sure the schema exists. */
export function openDatabase(file: string): Db {
  // Loaded through process.getBuiltinModule so bundlers leave it alone.
  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const db = new sqlite.DatabaseSync(file);
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
  db.exec(BASE_SETTINGS);
  return db;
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

export function audit(db: Db, action: string, entity: string, entityId: number | string | null, summary: string) {
  run(
    db,
    "INSERT INTO audit_log (at, action, entity, entity_id, summary) VALUES (?, ?, ?, ?, ?)",
    new Date().toISOString(),
    action,
    entity,
    entityId === null ? null : String(entityId),
    summary,
  );
}

export function getSetting(db: Db, key: string, fallback = ""): string {
  return get<{ value: string }>(db, "SELECT value FROM settings WHERE key = ?", key)?.value ?? fallback;
}

export function setSetting(db: Db, key: string, value: string) {
  run(db, "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value);
}

export const graceMins = (db: Db) => Number(getSetting(db, "late_grace_mins", "0")) || 0;

export function holidaySet(db: Db, from?: string, to?: string): Set<string> {
  const rows = from && to
    ? all<{ date: string }>(db, "SELECT date FROM holidays WHERE date BETWEEN ? AND ?", from, to)
    : all<{ date: string }>(db, "SELECT date FROM holidays");
  return new Set(rows.map((r) => r.date));
}
