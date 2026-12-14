// npm run db:reset  -> drop the app's own schema, recreate it and load the 26 weeks of placeholder data
// npm run db:empty  -> drop the app's own schema and recreate it with metric definitions only
import { resetSchema, schemaName } from "../lib/db-core";
import { openFromEnv } from "../lib/db-open";
import { seed } from "../lib/seed";

async function main() {
  const mode = process.argv[2];
  if (mode !== "reset" && mode !== "empty") {
    console.error("Usage: tsx scripts/db.ts reset|empty");
    process.exit(1);
  }
  if (process.env.DATABASE_URL && process.env.ALLOW_REMOTE_RESET !== "1") {
    console.error("DATABASE_URL is set, so this would wipe the hosted database's schema.");
    console.error("Refusing. Set ALLOW_REMOTE_RESET=1 if that is really what you want.");
    process.exit(1);
  }
  const where = process.env.DATABASE_URL ? "hosted Postgres" : "local PGlite in data/pg/";
  const db = await openFromEnv();
  try {
    await resetSchema(db);
    if (mode === "reset") {
      const result = await seed(db);
      console.log(`Schema "${schemaName()}" reset with placeholder data (${where}).`);
      console.log(`${result.weeks.length} weeks, ${result.weeks[0]} to ${result.weeks[result.weeks.length - 1]}.`);
    } else {
      console.log(`Schema "${schemaName()}" recreated empty: metric definitions only, no entries (${where}).`);
    }
  } finally {
    await db.close();
  }
  console.log("Stop the server before running this locally, and start it again afterwards.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Failed.");
  process.exit(1);
});
