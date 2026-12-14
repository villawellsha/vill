import { resetSchema, type Db } from "@/lib/db-core";
import { pgliteDb } from "@/lib/pg";
import { seedBase } from "@/lib/seed";

// One in-memory Postgres (PGlite) per test file; each test starts from a clean schema.
let shared: Promise<Db> | undefined;

export async function emptyDb(): Promise<Db> {
  shared ??= pgliteDb();
  const db = await shared;
  await resetSchema(db);
  return db;
}

/** A clean database with the halls, the six packages, their slots and the settings. */
export async function villaDb(): Promise<Db> {
  const db = await emptyDb();
  await seedBase(db);
  return db;
}
