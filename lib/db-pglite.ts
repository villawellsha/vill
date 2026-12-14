import { PGlite, type Transaction } from "@electric-sql/pglite";
import { ensureSchemaExists, schemaName, type Db } from "./db-core";

// PGlite: real Postgres compiled to WASM, no server. Used by the tests
// (in memory) and by local development when DATABASE_URL is unset (data/pg/).

type Queryable = Pick<PGlite | Transaction, "query">;

function wrap(q: Queryable, begin: (<T>(fn: (db: Db) => Promise<T>) => Promise<T>) | null): Db {
  const db: Db = {
    async all<T>(sql: string, params: unknown[] = []) {
      return (await q.query<T>(sql, params)).rows;
    },
    async get<T>(sql: string, params: unknown[] = []) {
      return (await q.query<T>(sql, params)).rows[0];
    },
    async run(sql: string, params: unknown[] = []) {
      return { rowCount: (await q.query(sql, params)).affectedRows ?? 0 };
    },
    tx<T>(fn: (db: Db) => Promise<T>) {
      // Inside a transaction, a nested call reuses it.
      return begin ? begin(fn) : fn(db);
    },
  };
  return db;
}

/** `dataDir` undefined = in memory. */
export async function openPglite(dataDir?: string): Promise<Db & { close(): Promise<void> }> {
  const pg = new PGlite(dataDir);
  await pg.waitReady;
  const schema = schemaName();
  await ensureSchemaExists(wrap(pg, null), schema);
  // One session, so a session-level search_path is safe here.
  await pg.query(`set search_path to ${schema}`);
  const db = wrap(pg, (fn) => pg.transaction((tx) => fn(wrap(tx, null))) as Promise<never>);
  return { ...db, close: () => pg.close() };
}
