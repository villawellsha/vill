// Opens the database and makes sure the app's schema exists. Server only:
// the drivers are imported lazily so nothing here reaches a browser bundle.
import type { PGlite, Transaction } from "@electric-sql/pglite";
import type { Sql, TransactionSql } from "postgres";
import { all, DbError, get, RuleError, run, transaction, type Db } from "./db-core";
import { BASE_SETTINGS, SCHEMA } from "./schema";
import { seed } from "./seed";

/** Raise this when SCHEMA changes, so running databases pick up the new tables on the next boot. */
const SCHEMA_VERSION = 2; // 2: the suite kit's tables (SPEC-07)

/** The schema that holds this app's tables: `DB_SCHEMA`, or `hr`. Never `public`. */
export function schemaName(): string {
  const name = process.env.DB_SCHEMA?.trim() || "hr";
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name) || name === "public" || name.startsWith("pg_")) {
    throw new Error("DB_SCHEMA must be a lowercase name (letters, digits, underscore) and cannot be public or start with pg_.");
  }
  return name;
}

// ── Errors: never let a driver message out, it can quote row values ─────────

function clean(error: unknown): never {
  if (error instanceof RuleError || error instanceof DbError) throw error;
  let code = error instanceof Error ? error.name : "unknown";
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") code = error.code;
  // Opt-in, for local debugging and tests only: driver messages can contain personal data.
  if (process.env.HRIS_DB_DEBUG === "1" && error instanceof Error) throw new DbError(`${code}: ${error.message}`);
  throw new DbError(code);
}

type Query = (sql: string, params: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }>;
type Begin = <T>(fn: (query: Query) => Promise<T>) => Promise<T>;

/** Builds a Db from "run one statement" and "run a transaction". */
function makeDb(query: Query, begin: Begin | null): Db {
  const safe: Query = (sql, params) => query(sql, params).catch(clean);
  const db: Db = {
    all: async <T>(sql: string, params: unknown[] = []) => (await safe(sql, params)).rows as T[],
    get: async <T>(sql: string, params: unknown[] = []) => (await safe(sql, params)).rows[0] as T | undefined,
    run: async (sql, params = []) => ({ rowCount: (await safe(sql, params)).rowCount }),
    tx: async <T>(fn: (db: Db) => Promise<T>): Promise<T> => {
      // Already inside a transaction: reuse it.
      if (!begin) return fn(db);
      let thrown: { error: unknown } | null = null;
      try {
        return await begin(async (inner) => {
          try {
            return await fn(makeDb(inner, null));
          } catch (error) {
            thrown = { error };
            throw error;
          }
        });
      } catch (error) {
        // What the callback threw goes out unchanged (rule errors); driver errors are cleaned.
        if (thrown) throw (thrown as { error: unknown }).error;
        return clean(error);
      }
    },
  };
  return db;
}

// ── PGlite: tests (in memory) and local development (a folder) ──────────────

export type Opened = { db: Db; close: () => Promise<void> };

export async function openPglite(dataDir: string | null, schema: string): Promise<Opened> {
  const { PGlite } = await import("@electric-sql/pglite");
  let pg: PGlite;
  try {
    pg = dataDir === null ? new PGlite() : new PGlite(dataDir);
    await pg.waitReady;
    // One embedded session, so a plain SET lasts for the life of the process.
    await pg.exec(`SET search_path TO "${schema}"`);
  } catch (error) {
    return clean(error);
  }
  const via = (target: PGlite | Transaction): Query => async (sql, params) => {
    const result = await target.query(sql, params);
    return { rows: result.rows, rowCount: result.affectedRows ?? 0 };
  };
  const begin: Begin = async (fn) => (await pg.transaction((tx) => fn(via(tx)))) as Awaited<ReturnType<typeof fn>>;
  return { db: makeDb(via(pg), begin), close: () => pg.close() };
}

// ── postgres.js: production, through the Supabase transaction pooler ────────

export async function openPostgres(url: string, schema: string): Promise<Opened> {
  const { default: postgres } = await import("postgres");
  const options = {
    // The transaction pooler cannot keep prepared statements or session SETs.
    prepare: false,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
  };
  let sql: Sql;
  // The schema is given as a connection parameter, so it holds on every pooled connection.
  // `pinned` is the fallback for a pooler that drops or refuses that parameter: then every
  // statement runs in a transaction that sets the schema for itself. Slower, never wrong.
  let pinned = false;
  try {
    sql = postgres(url, { ...options, connection: { search_path: schema } });
  } catch {
    // A malformed connection string: say so without repeating it.
    throw new DbError("DATABASE_URL is not a valid connection string");
  }
  try {
    const rows = await sql.unsafe("SHOW search_path");
    pinned = String(rows[0]?.search_path ?? "").replace(/["\s]/g, "") !== schema;
  } catch {
    await sql.end({ timeout: 1 }).catch(() => {});
    sql = postgres(url, options);
    await sql.unsafe("SELECT 1").catch(clean);
    pinned = true;
  }
  const pin = `SET LOCAL search_path TO "${schema}"`;
  const result = (rows: { count: number | null }) => ({ rows: rows as unknown as unknown[], rowCount: rows.count ?? 0 });
  const inTx = (tx: TransactionSql): Query => async (text, params) => result(await tx.unsafe(text, params as never[]));
  const direct: Query = pinned
    ? async (text, params) =>
        result(
          (await sql.begin(async (tx) => {
            await tx.unsafe(pin);
            return tx.unsafe(text, params as never[]);
          })) as unknown as { count: number | null },
        )
    : async (text, params) => result(await sql.unsafe(text, params as never[]));
  const begin: Begin = async (fn) =>
    (await sql.begin(async (tx) => {
      if (pinned) await tx.unsafe(pin);
      return fn(inTx(tx));
    })) as Awaited<ReturnType<typeof fn>>;
  return { db: makeDb(direct, begin), close: () => sql.end({ timeout: 5 }) };
}

// ── Schema and seed on first boot ───────────────────────────────────────────

/**
 * Creates the schema and tables when they are missing, in one transaction
 * behind the advisory lock, and loads the demo data the first time if asked.
 * A database that is already set up costs two short reads.
 */
export async function ensureSchema(db: Db, schema: string, options: { seed: boolean; today?: string }): Promise<void> {
  const exists = await get(db, "SELECT 1 AS x FROM information_schema.tables WHERE table_schema = $1 AND table_name = 'app_meta'", schema);
  if (exists) {
    const meta = await get<{ schema_version: number }>(db, "SELECT schema_version FROM app_meta WHERE id = 1");
    if (meta?.schema_version === SCHEMA_VERSION) return;
  }
  await transaction(db, async (db) => {
    // On the hosted database the schema is made in advance and this app's login may not create
    // schemas at all; "CREATE SCHEMA IF NOT EXISTS" asks for that right even when the schema exists.
    const present = await get(db, "SELECT 1 AS x FROM pg_namespace WHERE nspname = $1", schema);
    if (!present) await run(db, `CREATE SCHEMA "${schema}"`);
    // Never create tables anywhere else: stop if this connection is not looking at the app's schema.
    const current = await get<{ s: string | null }>(db, "SELECT current_schema() AS s");
    if (current?.s !== schema) throw new DbError(`the connection uses schema "${current?.s ?? "none"}", not "${schema}"`);
    for (const statement of SCHEMA) await run(db, statement);
    for (const statement of BASE_SETTINGS) await run(db, statement);
    const meta = await get(db, "SELECT id FROM app_meta WHERE id = 1");
    if (meta) {
      await run(db, "UPDATE app_meta SET schema_version = $1 WHERE id = 1", SCHEMA_VERSION);
      return;
    }
    if (options.seed) await seed(db, options.today);
    await run(db, "INSERT INTO app_meta (id, created_at, seeded, schema_version) VALUES (1, $1, $2, $3)", new Date().toISOString(), options.seed ? 1 : 0, SCHEMA_VERSION);
  });
}

/** Empties this app's schema only (its tables and functions), then sets it up again. Used by the reset scripts and by tests. */
export async function resetSchema(db: Db, schema: string, options: { seed: boolean; today?: string }): Promise<void> {
  await transaction(db, async (db) => {
    // The schema itself stays: on the hosted database this app's login could not create it again.
    const tables = await all<{ name: string }>(db, "SELECT tablename AS name FROM pg_tables WHERE schemaname = $1", schema);
    for (const t of tables) await run(db, `DROP TABLE IF EXISTS "${schema}"."${t.name}" CASCADE`);
    const functions = await all<{ sig: string }>(
      db,
      "SELECT p.oid::regprocedure::text AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = $1",
      schema,
    );
    for (const f of functions) await run(db, `DROP FUNCTION IF EXISTS ${f.sig} CASCADE`);
  });
  await ensureSchema(db, schema, options);
}
