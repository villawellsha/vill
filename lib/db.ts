import "server-only";
import path from "node:path";
import { createSchema, getMeta, schemaReady, setMeta, transaction, type Db } from "./db-core";
import { seed } from "./seed";

// One connection per server process, kept on globalThis so hot reloads and
// route bundles share it. With DATABASE_URL set it is a hosted Postgres
// (postgres.js); without it, a local PGlite database in data/pg/.
const holder = globalThis as unknown as { __stockDb?: Promise<Db> };

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  let db: Db;
  if (url) {
    db = await (await import("./db-postgres")).openPostgres(url);
  } else {
    const dir = process.env.PGLITE_DIR || path.join(process.cwd(), "data", "pg");
    (await import("node:fs")).mkdirSync(path.dirname(dir), { recursive: true });
    db = await (await import("./db-pglite")).openPglite(dir);
  }
  if (!(await schemaReady(db))) await createSchema(db);
  // Seed on first boot: a fresh database loads the placeholder data once.
  // `npm run db:empty` marks the schema initialised without seeding.
  await transaction(db, async (t) => {
    if ((await getMeta(t, "initialised")) === null) {
      await seed(t);
      await setMeta(t, "initialised", "seed");
    }
  });
  return db;
}

export function getDb(): Promise<Db> {
  if (!holder.__stockDb) {
    holder.__stockDb = open().catch((error) => {
      holder.__stockDb = undefined;
      // Never log the connection string.
      console.error(`Database could not be opened: ${error instanceof Error ? error.name : "unknown error"}`);
      throw new Error("The database could not be opened. Check DATABASE_URL and DB_SCHEMA on the server.");
    });
  }
  return holder.__stockDb;
}
