import type { TestDb } from "./db";

/**
 * Runs statements with triggers switched off, as the superuser: the only way
 * a test can give a record a date in the past (attendance long ago, a status
 * change twelve days back). Nothing in the app can do this.
 */
export async function backdated<T>(db: TestDb, fn: () => Promise<T>): Promise<T> {
  await db.pg.exec("set session_replication_role = replica");
  try {
    return await fn();
  } finally {
    await db.pg.exec("set session_replication_role = origin");
  }
}

/** The answer of rentals.kpi_values for one KPI, as the page's own function reads it. */
export type Answer = { key: string; from: string; to: string; value: number | null; detail: Record<string, unknown>; target: number | null };
