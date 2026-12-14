// The two implementations of Db. Server only: never import from a client component.
import type { PGlite, Transaction } from "@electric-sql/pglite";
import type postgres from "postgres";
import { schemaName, type Db } from "./db-core";

type Queryable = Pick<PGlite | Transaction, "query">;

function pgliteHandle(q: Queryable, begin: Db["tx"] | null): Db {
  const self: Db = {
    async all<T>(sql: string, params: unknown[] = []) {
      return (await q.query<T>(sql, params)).rows;
    },
    async get<T>(sql: string, params: unknown[] = []) {
      return (await q.query<T>(sql, params)).rows[0];
    },
    async run(sql: string, params: unknown[] = []) {
      return { rowCount: (await q.query(sql, params)).affectedRows ?? 0 };
    },
    tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
      return begin ? begin(fn) : fn(self);
    },
  };
  return self;
}

/** PGlite (Postgres compiled to WASM): tests in memory, local development in data/pg. */
export async function pgliteDb(dataDir?: string): Promise<Db & { close(): Promise<void> }> {
  const { PGlite } = await import("@electric-sql/pglite");
  const pg = new PGlite(dataDir);
  const schema = schemaName();
  const found = await pg.query("select 1 as found from pg_namespace where nspname = $1", [schema]);
  if (found.rows.length === 0) await pg.query(`create schema "${schema}"`);
  await pg.query(`set search_path to "${schema}"`);
  const db = pgliteHandle(pg, (fn) => pg.transaction((t) => fn(pgliteHandle(t, null))) as Promise<never>);
  return Object.assign(db, { close: () => pg.close() });
}

type Sql = postgres.Sql | postgres.TransactionSql;

function postgresHandle(sql: Sql, root: postgres.Sql | null): Db {
  const params = (list: unknown[]) => list as postgres.ParameterOrJSON<never>[];
  const self: Db = {
    async all<T>(text: string, list: unknown[] = []) {
      return (await sql.unsafe(text, params(list))) as unknown as T[];
    },
    async get<T>(text: string, list: unknown[] = []) {
      return ((await sql.unsafe(text, params(list))) as unknown as T[])[0];
    },
    async run(text: string, list: unknown[] = []) {
      return { rowCount: (await sql.unsafe(text, params(list))).count ?? 0 };
    },
    tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
      return root ? (root.begin((t) => fn(postgresHandle(t, null))) as Promise<T>) : fn(self);
    },
  };
  return self;
}

/** postgres.js, for the hosted database behind Supabase's transaction pooler. */
export async function postgresDb(url: string): Promise<Db & { close(): Promise<void> }> {
  const { default: connect } = await import("postgres");
  const schema = schemaName();
  const sql = connect(url, {
    prepare: false, // required by the transaction pooler
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    connection: { search_path: schema }, // the pooler keeps no session, so not a SET
    onnotice: () => {},
  });
  const db = postgresHandle(sql, sql);
  // Never "create schema if not exists": on the hosted database the schema already exists and the
  // app's login has no CREATE right, which Postgres checks before it checks existence (error 42501).
  const found = await db.get("select 1 as found from pg_namespace where nspname = $1", [schema]);
  if (!found) await db.run(`create schema "${schema}"`);
  return Object.assign(db, { close: () => sql.end({ timeout: 5 }) });
}
