import "server-only";
import type { Db } from "./db-core";
import { openFromEnv } from "./db-open";
import { migrate } from "./schema";

// One connection (pool) per server process, kept on `globalThis` so hot
// reloads in development do not open another. Tables are created on first use.
const holder = globalThis as unknown as { __shopDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  if (!holder.__shopDb) {
    holder.__shopDb = (async () => {
      const opened = await openFromEnv();
      await migrate(opened.db, opened.schema);
      return opened.db;
    })();
    // A failed connection must not be remembered for ever.
    holder.__shopDb.catch(() => {
      holder.__shopDb = undefined;
    });
  }
  return holder.__shopDb;
}
