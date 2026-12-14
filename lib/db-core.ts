// The data layer: one small interface, with postgres.js (hosted Postgres) and
// PGlite (tests and local development) behind it. SQL is Postgres SQL.

export interface Db {
  all<T>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T>(sql: string, params?: unknown[]): Promise<T | undefined>;
  run(sql: string, params?: unknown[]): Promise<{ rowCount: number }>;
  /** BEGIN ... COMMIT, ROLLBACK on throw. A nested call reuses the outer transaction. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

/** A problem the person using the app can fix; its message is shown to them. */
export class RuleError extends Error {}

/** The one advisory-lock number this app uses. */
export const WRITE_LOCK = 3203001;

/**
 * Every transaction that changes data goes through here. Its first statement
 * takes an advisory lock held until commit or rollback, so writers take turns:
 * two checkouts can never both read the same stock, and order codes never clash.
 */
export function writeTx<T>(db: Db, fn: (db: Db) => Promise<T>): Promise<T> {
  return db.tx(async (t) => {
    await t.run("select pg_advisory_xact_lock($1)", [WRITE_LOCK]);
    return fn(t);
  });
}

/** The schema holding this app's tables. Never `public`. */
export function schemaName(): string {
  const name = process.env.DB_SCHEMA || "shop";
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name) || name === "public") {
    throw new Error("DB_SCHEMA must be a lower-case identifier other than 'public'.");
  }
  return name;
}
