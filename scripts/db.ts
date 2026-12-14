// npm run seed      -> wipe this app's schema and load the villa's data with sample bookings
// npm run db:empty  -> wipe this app's schema and create the tables only (to see the empty states)
// Only the app's own schema (DB_SCHEMA, default "booking") is ever dropped.
import fs from "node:fs";
import path from "node:path";
import { resetSchema, schemaName } from "../lib/db-core";
import { pgliteDb, postgresDb } from "../lib/pg";
import { seed } from "../lib/seed";

async function main() {
  const mode = process.argv[2];
  if (mode !== "seed" && mode !== "empty") {
    console.error("Usage: tsx scripts/db.ts seed|empty");
    process.exit(1);
  }
  const remote = Boolean(process.env.DATABASE_URL);
  if (remote && process.env.ALLOW_REMOTE_RESET !== "1") {
    console.error("DATABASE_URL is set. This would wipe the hosted data. Set ALLOW_REMOTE_RESET=1 to do it on purpose.");
    process.exit(1);
  }
  const dir = path.join(process.cwd(), "data", "pg");
  if (!remote) fs.mkdirSync(dir, { recursive: true });
  const db = remote ? await postgresDb(process.env.DATABASE_URL!) : await pgliteDb(dir);
  const where = remote ? `the hosted database, schema "${schemaName()}"` : `data/pg, schema "${schemaName()}"`;
  if (mode === "seed") {
    const result = await seed(db);
    console.log(`Seeded ${where}: ${result.packages} packages, ${result.bookings} bookings, ${result.blocks} blocks.`);
  } else {
    await resetSchema(db);
    console.log(`Emptied ${where}: tables and settings only.`);
  }
  await db.close();
  if (!remote) console.log("The local database is used by one process at a time: stop the server before running this, then start it again.");
}

main().catch((error) => {
  console.error(`Failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
});
