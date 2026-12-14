// postgres.js: used when DATABASE_URL is set (Supabase transaction pooler).
import postgres from "postgres";
import type { Db } from "./db-core";
import type { OpenDb } from "./db-pglite";

type Rows = unknown[] & { count: number | null };
type Runner = { unsafe: (text: string, params?: never[]) => Promise<Rows> };
type Begin = <T>(fn: (db: Db) => Promise<T>) => Promise<T>;

function wrap(exec: (sql: string, params: unknown[]) => Promise<Rows>, begin: Begin | null): Db {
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

/** `schema` must already be a checked identifier (see schemaName()). */
export function openPostgres(url: string, schema: string): OpenDb {
  const sql = postgres(url, {
    // The pooler keeps no session: no prepared statements, and the
    // search_path travels with every connection instead of a session SET.
    prepare: false,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    connection: { search_path: schema },
    onnotice: () => {},
  });
  const direct = (q: Runner) => (text: string, params: unknown[]) => q.unsafe(text, params as never[]);

  // Belt and braces: some poolers drop connection parameters. Check once that
  // the search_path really arrived; if it did not, every statement runs in a
  // transaction that sets it locally, so the public schema is never touched.
  let honoured: Promise<boolean> | undefined;
  const searchPathHonoured = () =>
    (honoured ??= sql.unsafe("show search_path").then(
      (rows) => String((rows[0] as { search_path?: string } | undefined)?.search_path ?? "").split(",")[0].trim().replace(/"/g, "") === schema,
    ));

  const begin: Begin = async (fn) => {
    const pinned = !(await searchPathHonoured());
    return sql.begin(async (tx) => {
      const runner = tx as unknown as Runner;
      if (pinned) await runner.unsafe(`set local search_path to ${schema}`);
      return fn(wrap(direct(runner), null));
    }) as Promise<never>;
  };
  const exec = async (text: string, params: unknown[]): Promise<Rows> => {
    if (await searchPathHonoured()) return direct(sql as unknown as Runner)(text, params);
    return sql.begin(async (tx) => {
      const runner = tx as unknown as Runner;
      await runner.unsafe(`set local search_path to ${schema}`);
      return runner.unsafe(text, params as never[]);
    }) as Promise<Rows>;
  };
  return { db: wrap(exec, begin), close: () => sql.end({ timeout: 5 }) };
}
