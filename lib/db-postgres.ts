// postgres.js: used when DATABASE_URL is set (Supabase transaction pooler).
import postgres from "postgres";
import type { Db } from "./db-core";
import type { OpenDb } from "./db-pglite";

type Runner = { unsafe: (text: string, params?: never[]) => Promise<unknown[] & { count: number | null }> };

function wrap(q: Runner, begin: (<T>(fn: (db: Db) => Promise<T>) => Promise<T>) | null): Db {
  const exec = (sql: string, params: unknown[]) => q.unsafe(sql, params as never[]);
  const db: Db = {
    async all<T>(sql: string, params: unknown[] = []) {
      return [...(await exec(sql, params))] as T[];
    },
    async get<T>(sql: string, params: unknown[] = []) {
      return (await exec(sql, params))[0] as T | undefined;
    },
    async run(sql: string, params: unknown[] = []) {
      return { rowCount: (await exec(sql, params)).count ?? 0 };
    },
    tx<T>(fn: (db: Db) => Promise<T>) {
      return begin ? begin(fn) : fn(db);
    },
  };
  return db;
}

export function openPostgres(url: string, schema: string): OpenDb {
  const sql = postgres(url, {
    // The pooler keeps no session: no prepared statements, and the
    // search_path travels with every connection instead of a SET.
    prepare: false,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    connection: { search_path: schema },
    onnotice: () => {},
  });
  const db = wrap(sql as unknown as Runner, (fn) => sql.begin((tx) => fn(wrap(tx as unknown as Runner, null))) as Promise<never>);
  return { db, close: () => sql.end({ timeout: 5 }) };
}
