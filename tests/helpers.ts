import { resetSchema, type Db } from "@/lib/db-core";
import { openPglite } from "@/lib/db-pglite";

// One in-memory Postgres (PGlite) per test file; `freshDb()` hands it back with
// the schema dropped and recreated, holding the metric definitions and nothing else.
let shared: Promise<Db> | null = null;

export async function freshDb(): Promise<Db> {
  shared ??= openPglite();
  const db = await shared;
  await resetSchema(db);
  return db;
}

export const metricId = async (db: Db, key: string) => (await db.get<{ id: number }>("select id from metrics where key = $1", [key]))!.id;

/** Writes one entered value straight into the table (the entry action has its own tests). */
export async function put(db: Db, key: string, week: string, value: number): Promise<void> {
  await db.run(
    `insert into entries (metric_id, week_start, value, source) values ($1, $2, $3, 'manual')
     on conflict (metric_id, week_start) do update set value = excluded.value`,
    [await metricId(db, key), week, value],
  );
}

export async function putMany(db: Db, key: string, byWeek: Record<string, number>): Promise<void> {
  for (const [week, value] of Object.entries(byWeek)) await put(db, key, week, value);
}

export async function setRule(db: Db, key: string, target: number | null, alarmWeeks: number | null): Promise<void> {
  await db.run("update metrics set target = $2, alarm_weeks = $3 where key = $1", [key, target, alarmWeeks]);
}

export async function override(db: Db, key: string, week: string, target: number): Promise<void> {
  await db.run("insert into targets_override (metric_id, week_start, target) values ($1, $2, $3)", [await metricId(db, key), week, target]);
}
