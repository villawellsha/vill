/**
 * The small database interface rule code is written against, so the same
 * functions run on the hosted database (postgres.js) and in tests (PGlite).
 * Placeholders are $1, $2, … and every table is written as `rentals.<name>`.
 */
export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  /** BEGIN … COMMIT, ROLLBACK when `fn` throws. */
  tx<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
}
