import "server-only";
import fs from "node:fs";
import path from "node:path";
import type { Db } from "./db-core";
import { ensureSchema, openPglite, openPostgres, schemaName } from "./db-open";

// One connection pool for the whole server process. `globalThis` keeps it
// across hot reloads in development. The promise is stored, so requests that
// arrive during start-up all wait for the same set-up.
const holder = globalThis as unknown as { __hrisDb?: Promise<Db> };

async function open(): Promise<Db> {
  const schema = schemaName();
  const url = process.env.DATABASE_URL;
  let db: Db;
  if (url) {
    db = (await openPostgres(url, schema)).db;
  } else {
    if (process.env.VERCEL) throw new Error("DATABASE_URL is not set. On Vercel the data must live in Postgres.");
    // Local development: real Postgres compiled to WASM, kept in data/pg/.
    const dir = path.join(process.cwd(), "data", "pg");
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    db = (await openPglite(dir, schema)).db;
  }
  // Seed on first boot: a fresh clone runs with zero setup.
  await ensureSchema(db, schema, { seed: true });
  return db;
}

export function getDb(): Promise<Db> {
  if (!holder.__hrisDb) {
    holder.__hrisDb = open().catch((error) => {
      // Let the next request try again instead of keeping a failed start-up.
      holder.__hrisDb = undefined;
      throw error;
    });
  }
  return holder.__hrisDb;
}
