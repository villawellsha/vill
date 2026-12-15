// The data layer: one small interface, two implementations behind it
// (postgres.js for a hosted Postgres, PGlite for tests and local development).
// SQL is Postgres SQL with $1, $2 placeholders, written once.
import { SCHEMA } from "./schema";
import type { Actor } from "./types";

export interface Db {
  all<T>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T>(sql: string, params?: unknown[]): Promise<T | undefined>;
  run(sql: string, params?: unknown[]): Promise<{ rowCount: number }>;
  /** BEGIN ... COMMIT, ROLLBACK on throw. A nested call reuses the outer transaction. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  /** Several statements in one string, no parameters. Used for the schema only. */
  script(sql: string): Promise<void>;
}

/** Every table lives in the app's own schema, never in `public`. */
export function schemaName(): string {
  const name = process.env.DB_SCHEMA || "stock";
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name) || name === "public") {
    throw new Error("DB_SCHEMA must be a lowercase name (letters, digits, underscore) and not 'public'.");
  }
  return name;
}

// One fixed number for this app. Every writing transaction takes this lock
// first, so writers take turns exactly as BEGIN IMMEDIATE made them do.
const ADVISORY_LOCK = 742_205;

/**
 * Runs `fn` in one transaction that starts by taking the app's advisory lock;
 * everything is rolled back if it throws. A call made inside another joins
 * the outer transaction, so a posting is always all or nothing.
 */
export function transaction<T>(db: Db, fn: (db: Db) => Promise<T>): Promise<T> {
  return db.tx(async (t) => {
    await t.run("select pg_advisory_xact_lock($1)", [ADVISORY_LOCK]);
    return fn(t);
  });
}

/** Creates the tables, indexes and triggers when they are missing. */
export async function createSchema(db: Db): Promise<void> {
  await transaction(db, async (t) => {
    await t.script(SCHEMA);
    await setMeta(t, "schema_version", SCHEMA_VERSION);
  });
}

/** Bump when lib/schema.ts changes, so running copies apply it once. */
export const SCHEMA_VERSION = "2";

/**
 * Empties the app's own schema by dropping every table and function inside
 * it. The schema itself is never dropped: on the hosted database the app's
 * login could not create it again.
 */
export async function emptySchema(db: Db): Promise<void> {
  const name = schemaName();
  await transaction(db, async (t) => {
    const tables = await t.all<{ tablename: string }>("select tablename from pg_tables where schemaname = $1", [name]);
    for (const table of tables) await t.script(`drop table if exists ${name}."${table.tablename.replace(/"/g, '""')}" cascade`);
    const functions = await t.all<{ signature: string }>(
      "select p.oid::regprocedure::text as signature from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = $1",
      [name],
    );
    for (const fn of functions) await t.script(`drop function if exists ${fn.signature} cascade`);
  });
}

/** True when the schema's tables are already there (so a cold start can skip the DDL). */
export async function schemaReady(db: Db): Promise<boolean> {
  const row = await db.get("select 1 as x from pg_tables where schemaname = $1 and tablename = 'app_meta'", [schemaName()]);
  if (!row) return false;
  return (await getMeta(db, "schema_version")) === SCHEMA_VERSION;
}

/** A problem the person using the app can fix; its message is shown to them. */
export class RuleError extends Error {}

/** The signed-in role is not allowed to do this. */
export class ForbiddenError extends RuleError {}

export function requireOwner(actor: Actor): void {
  if (actor.role !== "owner") throw new ForbiddenError("Only the owner can do this. Ask the owner, or log in with the owner password.");
}

/** Cost corrections, the ledger check and the integration page: the owner, not the suite Manager. */
export function requireFullOwner(actor: Actor): void {
  requireOwner(actor);
  if (actor.manager) throw new ForbiddenError("Only the owner can do this. A manager login cannot.");
}

export async function getMeta(db: Db, key: string): Promise<string | null> {
  return (await db.get<{ value: string }>("select value from app_meta where key = $1", [key]))?.value ?? null;
}

export async function setMeta(db: Db, key: string, value: string): Promise<void> {
  await db.run("insert into app_meta (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value", [key, value]);
}
