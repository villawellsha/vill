import "server-only";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "./db-core";

// One connection for the whole server process. `globalThis` keeps it across
// hot reloads in development.
const holder = globalThis as unknown as { __villaDb?: DatabaseSync };

export function dbPath(): string {
  return process.env.VILLA_DB_PATH || path.join(process.cwd(), "data", "villa.db");
}

/** A new database starts empty (tables and settings only). `npm run seed` loads the villa's data. */
export function getDb(): DatabaseSync {
  if (holder.__villaDb) return holder.__villaDb;
  const file = dbPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = openDatabase(file);
  holder.__villaDb = db;
  return db;
}
