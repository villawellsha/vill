import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { SCHEMA } from "./schema";
import type { Actor } from "./types";

export type Db = DatabaseSync;

/** Opens a database file (or ":memory:") and makes sure the schema exists. */
export function openDatabase(file: string): Db {
  // Loaded through process.getBuiltinModule so bundlers leave it alone.
  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const db = new sqlite.DatabaseSync(file);
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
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

const depth = new WeakMap<Db, number>();

/**
 * Runs `fn` in one BEGIN IMMEDIATE transaction; everything is rolled back if
 * it throws. A call made inside another joins the outer transaction, so a
 * posting is always all or nothing.
 */
export function transaction<T>(db: Db, fn: () => T): T {
  const level = depth.get(db) ?? 0;
  if (level > 0) return fn();
  db.exec("BEGIN IMMEDIATE");
  depth.set(db, 1);
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  } finally {
    depth.set(db, 0);
  }
}

/** A problem the person using the app can fix; its message is shown to them. */
export class RuleError extends Error {}

/** The signed-in role is not allowed to do this. */
export class ForbiddenError extends RuleError {}

export function requireOwner(actor: Actor): void {
  if (actor.role !== "owner") throw new ForbiddenError("Only the owner can do this. Ask the owner, or log in with the owner password.");
}

export function getMeta(db: Db, key: string): string | null {
  return get<{ value: string }>(db, "SELECT value FROM app_meta WHERE key = ?", key)?.value ?? null;
}
