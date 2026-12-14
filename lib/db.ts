import "server-only";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "./db-core";
import { seed } from "./seed";

// One connection for the whole server process. `globalThis` keeps it across
// hot reloads in development.
const holder = globalThis as unknown as { __kpiDb?: DatabaseSync };

export function dbPath(): string {
  return process.env.KPI_DB_PATH || path.join(process.cwd(), "data", "kpi.db");
}

export function getDb(): DatabaseSync {
  if (holder.__kpiDb) return holder.__kpiDb;
  const file = dbPath();
  const isNew = !fs.existsSync(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = openDatabase(file);
  // Seed on first boot: a fresh clone runs with 26 weeks of placeholder data.
  if (isNew) seed(db);
  holder.__kpiDb = db;
  return db;
}
