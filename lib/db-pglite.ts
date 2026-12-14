// PGlite: real Postgres compiled to WASM, no server. Used by the tests
// (in memory) and by local development when DATABASE_URL is unset (data/pg/).
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { schemaName, type Db } from "./db-core";

type Queryable = Pick<PGlite | Transaction, "query" | "exec">;

function wrap(q: Queryable, begin: Db["tx"] | null): Db {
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
    async script(sql: string) {
      await q.exec(sql);
    },
    tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
      // Already inside a transaction: join it.
      return begin ? begin(fn) : fn(db);
    },
  };
  return db;
}

/** `dataDir` undefined = in memory. */
export async function openPglite(dataDir?: string): Promise<Db> {
  const pg = new PGlite(dataDir);
  await pg.waitReady;
  const name = schemaName();
  // PGlite is a single session, so a session-level search_path is safe here.
  const found = await pg.query("select 1 as x from pg_namespace where nspname = $1", [name]);
  if (found.rows.length === 0) await pg.exec(`create schema ${name}`);
  await pg.exec(`set search_path to ${name}`);
  return wrap(pg, (fn) => pg.transaction((tx) => fn(wrap(tx, null))) as Promise<never>);
}
