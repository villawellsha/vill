import "server-only";
import { ensureSchema, type Db } from "./db-core";
import { openFromEnv } from "./db-open";
import { seed } from "./seed";

// One connection (pool) per server process, created once. `globalThis` keeps it
// across hot reloads in development.
const holder = globalThis as unknown as { __kpiDb?: Promise<Db> };

async function boot(): Promise<Db> {
  const db = await openFromEnv();
  const { isNew } = await ensureSchema(db);
  // Seed on first boot: a fresh database starts with 26 weeks of placeholder data.
  if (isNew) await seed(db);
  return db;
}

export function getDb(): Promise<Db> {
  if (!holder.__kpiDb) {
    holder.__kpiDb = boot().catch((error) => {
      holder.__kpiDb = undefined; // let the next request try again
      throw error;
    });
  }
  return holder.__kpiDb;
}
