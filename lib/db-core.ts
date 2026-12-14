/**
 * The whole data layer goes through this small async interface. Production
 * talks to Postgres (postgres.js); tests and local development use PGlite.
 * Both are opened in `db-open.ts`. SQL is Postgres SQL with $1, $2 placeholders.
 */
export interface Db {
  all<T>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T>(sql: string, params?: unknown[]): Promise<T | undefined>;
  run(sql: string, params?: unknown[]): Promise<{ rowCount: number }>;
  /** BEGIN ... COMMIT, ROLLBACK on throw. A nested call reuses the outer transaction. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

export function all<T>(db: Db, sql: string, ...params: unknown[]): Promise<T[]> {
  return db.all<T>(sql, params);
}

export function get<T>(db: Db, sql: string, ...params: unknown[]): Promise<T | undefined> {
  return db.get<T>(sql, params);
}

export async function run(db: Db, sql: string, ...params: unknown[]): Promise<{ changes: number }> {
  return { changes: (await db.run(sql, params)).rowCount };
}

/** Runs an INSERT that ends in `RETURNING id` and gives back the new id. */
export async function insert(db: Db, sql: string, ...params: unknown[]): Promise<number> {
  const row = await db.get<{ id: number }>(sql, params);
  if (!row) throw new Error("Insert returned no id");
  return Number(row.id);
}

/** One fixed number for this app: every writer takes this lock first, so writers take turns. */
export const WRITE_LOCK = 47120031;

const locked = new WeakSet<Db>();

/**
 * Runs `fn` in one write transaction; everything is rolled back if it throws.
 * The first statement takes the app's advisory lock, which is released at
 * COMMIT or ROLLBACK. Use the `db` handed to `fn` for every statement inside.
 */
export function transaction<T>(db: Db, fn: (db: Db) => Promise<T>): Promise<T> {
  if (locked.has(db)) return fn(db);
  return db.tx(async (tx) => {
    if (!locked.has(tx)) {
      await tx.run(`SELECT pg_advisory_xact_lock(${WRITE_LOCK})`);
      locked.add(tx);
    }
    return fn(tx);
  });
}

/** A problem the person using the app can fix; its message is shown to them. */
export class RuleError extends Error {}

/**
 * A database failure with the details removed: driver messages can quote the
 * values of a row (salaries, ID numbers), so only the error code is kept.
 */
export class DbError extends Error {
  constructor(public readonly code: string) {
    super(`Database error (${code})`);
    this.name = "DbError";
  }
}

export async function audit(db: Db, action: string, entity: string, entityId: number | string | null, summary: string): Promise<void> {
  await run(
    db,
    "INSERT INTO audit_log (at, action, entity, entity_id, summary) VALUES ($1, $2, $3, $4, $5)",
    new Date().toISOString(),
    action,
    entity,
    entityId === null ? null : String(entityId),
    summary,
  );
}

export async function getSetting(db: Db, key: string, fallback = ""): Promise<string> {
  return (await get<{ value: string }>(db, "SELECT value FROM settings WHERE key = $1", key))?.value ?? fallback;
}

export async function setSetting(db: Db, key: string, value: string): Promise<void> {
  await run(db, "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value", key, value);
}

export const graceMins = async (db: Db) => Number(await getSetting(db, "late_grace_mins", "0")) || 0;

export async function holidaySet(db: Db, from?: string, to?: string): Promise<Set<string>> {
  const rows = from && to
    ? await all<{ date: string }>(db, "SELECT date FROM holidays WHERE date BETWEEN $1 AND $2", from, to)
    : await all<{ date: string }>(db, "SELECT date FROM holidays");
  return new Set(rows.map((r) => r.date));
}
