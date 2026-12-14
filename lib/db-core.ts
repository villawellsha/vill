import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { DEFAULT_SETTINGS, SCHEMA } from "./schema";

export type Db = DatabaseSync;

/** Opens a database file (or ":memory:") and makes sure the schema exists. */
export function openDatabase(file: string): Db {
  // Loaded through process.getBuiltinModule so bundlers leave it alone.
  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const db = new sqlite.DatabaseSync(file);
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec(SCHEMA);
  const insert = db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)");
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) insert.run(key, value);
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

/**
 * Runs `fn` in one BEGIN IMMEDIATE transaction: the write lock is taken up
 * front, so two checkouts can never both read the same stock and both write.
 * Everything is rolled back if `fn` throws.
 */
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
