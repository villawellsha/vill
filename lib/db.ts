import "server-only";
import fs from "node:fs";
import path from "node:path";
import { openDatabase, type Db } from "./db-core";

// One connection for the whole server process. `globalThis` keeps it across
// hot reloads in development.
const holder = globalThis as unknown as { __storeDb?: Db };

export function dbPath(): string {
  return process.env.STORE_DB_PATH || path.join(process.cwd(), "data", "store.db");
}

export function getDb(): Db {
  if (holder.__storeDb) return holder.__storeDb;
  const file = dbPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = openDatabase(file);
  holder.__storeDb = db;
  return db;
}
