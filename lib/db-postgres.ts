import postgres from "postgres";
import { ensureSchemaExists, schemaName, type Db } from "./db-core";

// postgres.js, for the hosted database (Supabase transaction pooler).

type Sql = postgres.Sql | postgres.TransactionSql;
type Param = postgres.ParameterOrJSON<never>;

function wrap(sql: Sql, root: postgres.Sql | null): Db {
  const db: Db = {
    async all<T>(text: string, params: unknown[] = []) {
      return [...(await sql.unsafe(text, params as Param[]))] as T[];
    },
    async get<T>(text: string, params: unknown[] = []) {
      return (await sql.unsafe(text, params as Param[]))[0] as T | undefined;
    },
    async run(text: string, params: unknown[] = []) {
      return { rowCount: (await sql.unsafe(text, params as Param[])).count ?? 0 };
    },
    tx<T>(fn: (db: Db) => Promise<T>) {
      if (!root) return fn(db);
      return root.begin((tx) => fn(wrap(tx, null))) as Promise<T>;
    },
  };
  return db;
}

export async function openPostgres(url: string): Promise<Db & { close(): Promise<void> }> {
  const schema = schemaName();
  const sql = postgres(url, {
    // The transaction pooler does not support prepared statements or keep sessions,
    // so search_path is a connection parameter, not a session SET.
    prepare: false,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    connection: { search_path: schema },
    onnotice: () => {},
  });
  const db = wrap(sql, sql);
  // Checks pg_namespace and creates the schema only when it is missing.
  await ensureSchemaExists(db, schema);
  return { ...db, close: () => sql.end({ timeout: 5 }) };
}
