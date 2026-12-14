// The data layer: one small interface with two implementations behind it
// (lib/pg.ts): postgres.js for the hosted database, PGlite for tests and for
// local development. All SQL is Postgres SQL with $1, $2 placeholders.
import { SCHEMA } from "./schema";
import { DEFAULT_SETTINGS } from "./settings";

export { RuleError, SlotTakenError } from "./errors";

export interface Db {
  all<T>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T>(sql: string, params?: unknown[]): Promise<T | undefined>;
  run(sql: string, params?: unknown[]): Promise<{ rowCount: number }>;
  /** BEGIN … COMMIT, ROLLBACK on throw. A nested call reuses the outer transaction. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

/** One fixed number for this app. Every writing transaction takes this lock first. */
export const WRITE_LOCK = 420404;

/**
 * A transaction that changes data. Its first statement takes the app's
 * advisory lock, so writers take turns (what BEGIN IMMEDIATE did in SQLite):
 * two bookings can never both pass the availability check. The lock is
 * released when the transaction ends. Always use the `db` handed to `fn`.
 */
export function writeTx<T>(db: Db, fn: (db: Db) => Promise<T>): Promise<T> {
  return db.tx(async (t) => {
    await t.run("select pg_advisory_xact_lock($1)", [WRITE_LOCK]);
    return fn(t);
  });
}

export function schemaName(): string {
  const name = process.env.DB_SCHEMA || "booking";
  if (!/^[a-z_][a-z0-9_]*$/.test(name) || name === "public") throw new Error("DB_SCHEMA must be a simple lower-case name other than public.");
  return name;
}

/** Creates the tables and the settings rows when they are missing. */
export async function ensureSchema(db: Db): Promise<void> {
  await writeTx(db, async (t) => {
    for (const statement of SCHEMA) await t.run(statement);
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      await t.run("insert into settings (key, value) values ($1, $2) on conflict (key) do nothing", [key, value]);
    }
  });
}

/**
 * Empties this app's own schema: drops every table and function inside it,
 * then creates the tables again. The schema itself is never dropped, because
 * the app's login could not create it again on the hosted database.
 */
export async function resetSchema(db: Db): Promise<void> {
  const schema = schemaName();
  await writeTx(db, async (t) => {
    const tables = await t.all<{ tablename: string }>("select tablename from pg_tables where schemaname = $1", [schema]);
    for (const { tablename } of tables) await t.run(`drop table if exists "${schema}"."${tablename}" cascade`);
    const functions = await t.all<{ name: string; args: string }>(
      `select p.proname as name, pg_get_function_identity_arguments(p.oid) as args
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = $1 and p.prokind = 'f'`,
      [schema],
    );
    for (const f of functions) await t.run(`drop function if exists "${schema}"."${f.name}"(${f.args}) cascade`);
  });
  await ensureSchema(db);
}

export async function insertId(db: Db, sql: string, params: unknown[]): Promise<number> {
  const row = await db.get<{ id: number }>(sql + " returning id", params);
  if (!row) throw new Error("Insert returned no row.");
  return row.id;
}
