import { defaultSort, METRIC_DEFS } from "./metric-defs";
import { SCHEMA } from "./schema";

/**
 * The whole data layer goes through this interface. Two implementations:
 * postgres.js (lib/db-postgres.ts, when DATABASE_URL is set) and PGlite
 * (lib/db-pglite.ts, for tests and local development). SQL is Postgres SQL
 * with $1, $2 placeholders.
 */
export interface Db {
  all<T>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T>(sql: string, params?: unknown[]): Promise<T | undefined>;
  run(sql: string, params?: unknown[]): Promise<{ rowCount: number }>;
  /** BEGIN … COMMIT, ROLLBACK on throw. A nested call reuses the outer transaction. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

/** A problem the person using the app can fix; its message is shown to them. */
export class RuleError extends Error {}

/** The fixed advisory-lock number for this app: writers take turns. */
export const WRITE_LOCK = 3206;

/**
 * A transaction that changes data. Its first statement takes the app's advisory
 * lock, so two writers never interleave (what BEGIN IMMEDIATE did on SQLite).
 */
export function writeTx<T>(db: Db, fn: (db: Db) => Promise<T>): Promise<T> {
  return db.tx(async (t) => {
    await t.run("select pg_advisory_xact_lock($1)", [WRITE_LOCK]);
    return fn(t);
  });
}

const DEFAULT_SCHEMA = "kpi";

/** The schema that holds this app's tables. Never "public". */
export function schemaName(): string {
  const name = process.env.DB_SCHEMA || DEFAULT_SCHEMA;
  if (!/^[a-z_][a-z0-9_]{0,48}$/.test(name)) throw new Error("DB_SCHEMA must be lowercase letters, digits and underscores.");
  if (name === "public" || name.startsWith("pg_")) throw new Error("DB_SCHEMA must be the app's own schema, not public or a system schema.");
  return name;
}

/**
 * Creates the tables when they are missing and loads the metric definitions.
 * Returns true when this call initialised a brand-new schema (so the caller
 * may seed it). The implementations have already created the schema itself
 * and pointed search_path at it.
 */
export async function ensureSchema(db: Db): Promise<{ isNew: boolean }> {
  return writeTx(db, async (t) => {
    for (const statement of SCHEMA) await t.run(statement);
    const meta = await t.get<{ id: number }>("select id from app_meta where id = 1");
    if (meta) return { isNew: false };
    await t.run("insert into app_meta (id) values (1)");
    await loadMetricDefinitions(t);
    return { isNew: true };
  });
}

/** Inserts the starting metrics into an empty metrics table. */
export async function loadMetricDefinitions(db: Db): Promise<void> {
  const count = (await db.get<{ n: number }>("select count(*)::int as n from metrics"))?.n ?? 0;
  if (count > 0) return;
  await insertMany(
    db,
    "metrics",
    ["key", "name", "help", "unit", "direction", "category", "kind", "aggregation", "placement", "target", "alarm_weeks", "sort", "system"],
    METRIC_DEFS.map((m, i) => [m.key, m.name, m.help, m.unit, m.direction, m.category, m.kind, m.aggregation, m.placement, m.target, m.alarm_weeks, defaultSort(m.key, i), m.system]),
  );
}

/** One INSERT for many rows. `suffix` is for an ON CONFLICT clause. */
export async function insertMany(db: Db, table: string, columns: string[], rows: unknown[][], suffix = ""): Promise<void> {
  const CHUNK = 500;
  for (let start = 0; start < rows.length; start += CHUNK) {
    const chunk = rows.slice(start, start + CHUNK);
    const params: unknown[] = [];
    const tuples = chunk.map((row) => `(${row.map((value) => `$${params.push(value)}`).join(", ")})`);
    await db.run(`insert into ${table} (${columns.join(", ")}) values ${tuples.join(", ")} ${suffix}`, params);
  }
}

/** Drops and recreates the app's own schema only. Used by db:reset, db:empty and tests. */
export async function resetSchema(db: Db): Promise<void> {
  const schema = schemaName();
  await db.run(`drop schema if exists ${schema} cascade`);
  await db.run(`create schema ${schema}`);
  await ensureSchema(db);
}
