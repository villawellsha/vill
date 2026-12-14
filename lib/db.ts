import "server-only";
import fs from "node:fs";
import path from "node:path";
import { ensureSchema, type Db } from "./db-core";
import { pgliteDb, postgresDb } from "./pg";

// One connection (pool) for the whole server process. `globalThis` keeps it
// across hot reloads in development.
const holder = globalThis as unknown as { __villaDb?: Promise<Db> };

export function localDataDir(): string {
  return path.join(process.cwd(), "data", "pg");
}

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  let db: Db;
  if (url) {
    db = await postgresDb(url);
  } else {
    fs.mkdirSync(localDataDir(), { recursive: true });
    db = await pgliteDb(localDataDir());
  }
  // A new database starts empty (tables and settings only). `npm run seed` loads the villa's data.
  await ensureSchema(db);
  return db;
}

export function getDb(): Promise<Db> {
  if (!holder.__villaDb) {
    holder.__villaDb = open().catch((error) => {
      holder.__villaDb = undefined;
      // Never print the connection string.
      throw new Error(`Could not open the database (${error instanceof Error ? error.name : "error"}).`);
    });
  }
  return holder.__villaDb;
}
