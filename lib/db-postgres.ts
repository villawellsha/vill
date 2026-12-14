// postgres.js: the hosted database (Supabase, through its transaction pooler).
import postgres from "postgres";
import { schemaName, type Db } from "./db-core";

type Sql = postgres.Sql | postgres.TransactionSql;

function wrap(sql: Sql, root: postgres.Sql | null): Db {
  const db: Db = {
    async all<T>(text: string, params: unknown[] = []) {
      return (await sql.unsafe(text, params as postgres.ParameterOrJSON<never>[])) as unknown as T[];
    },
    async get<T>(text: string, params: unknown[] = []) {
      return ((await sql.unsafe(text, params as postgres.ParameterOrJSON<never>[])) as unknown as T[])[0];
    },
    async run(text: string, params: unknown[] = []) {
      return { rowCount: (await sql.unsafe(text, params as postgres.ParameterOrJSON<never>[])).count ?? 0 };
    },
    async script(text: string) {
      // No parameters: sent with the simple protocol, which allows several statements.
      await sql.unsafe(text);
    },
    tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
      if (!root) return fn(db);
      return root.begin((tsql) => fn(wrap(tsql, null))) as Promise<T>;
    },
  };
  return db;
}

export async function openPostgres(url: string): Promise<Db> {
  const name = schemaName();
  const sql = postgres(url, {
    // prepare: false is required by the Supabase transaction pooler.
    prepare: false,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    // The pooler keeps no sessions, so the search path is a connection parameter, not a SET.
    connection: { search_path: name },
    onnotice: () => {},
    // count(*) and sum() come back as bigint: read them as numbers, as PGlite does.
    types: { bigint: { to: 20, from: [20], parse: (v: string) => Number(v), serialize: (v: number) => String(v) } },
  });
  // Never "create schema if not exists": on the hosted database the schema
  // already exists and the app's login has no CREATE right on the database,
  // which Postgres checks before it checks existence.
  const found = await sql.unsafe("select 1 as x from pg_namespace where nspname = $1", [name]);
  if (found.length === 0) await sql.unsafe(`create schema ${name}`);
  return wrap(sql, sql);
}
