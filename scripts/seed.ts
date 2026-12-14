// npm run seed      -> drop every table in this app's own schema, rebuild them and load the demo data
// npm run db:empty  -> the same, but leave the store empty (tables and default settings only)
// The schema itself is never dropped, and no other schema is touched.
// Stop the app first when using the local PGlite database: only one process may open it.
import { openFromEnv } from "../lib/db-open";
import { resetSchema } from "../lib/schema";
import { seed } from "../lib/seed";

async function main() {
  const empty = process.argv[2] === "empty";
  if (process.env.DATABASE_URL && process.env.ALLOW_REMOTE_RESET !== "1") {
    console.error("Refusing to wipe the hosted database. DATABASE_URL is set; run again with ALLOW_REMOTE_RESET=1 if you really mean it.");
    process.exit(1);
  }
  const opened = await openFromEnv();
  try {
    await resetSchema(opened.db, opened.schema);
    if (!empty) await seed(opened.db);
  } finally {
    await opened.close();
  }
  console.log(`${empty ? "Empty store created" : "Store seeded with demo data"}: ${opened.where}`);
}

main().catch((error) => {
  console.error(`Seed failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
});
