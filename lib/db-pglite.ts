// PGlite: real Postgres compiled to WASM. Used by the tests (in memory) and by
// local development when DATABASE_URL is unset (files under data/pg).
import { PGlite, type Transaction } from "@electric-sql/pglite";
import type { Db } from "./db-core";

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
      return begin ? begin(fn) : fn(db);
    },
  };
  return db;
}

export type OpenDb = { db: Db; close: () => Promise<void> };

/** `dir` undefined gives a private in-memory database. */
export async function openPglite(schema: string, dir?: string): Promise<OpenDb> {
  const pg = new PGlite(dir);
  await pg.waitReady;
  const found = await pg.query("select 1 from pg_namespace where nspname = $1", [schema]);
  if (found.rows.length === 0) await pg.query(`create schema ${schema}`);
  // One embedded session for the life of the process, so SET is enough here.
  await pg.query(`set search_path to ${schema}`);
  const db = wrap(pg, (fn) => pg.transaction((tx) => fn(wrap(tx, null))) as Promise<never>);
  return { db, close: () => pg.close() };
}
