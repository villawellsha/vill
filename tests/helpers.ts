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
