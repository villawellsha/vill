// npm run suite:demo  -> empty this app's schema and load the demo data that
// agrees with the other five apps (SPEC-07 section 7, SUITE-NOTES section 9).
// Works on the local PGlite database. Refuses NODE_ENV=production always, and
// a DATABASE_URL unless ALLOW_REMOTE_RESET=1. The schema itself is never dropped.
import fs from "node:fs";
import path from "node:path";
import { createSchema, emptySchema, schemaName, setMeta, transaction, type Db } from "../lib/db-core";
import { manilaToday } from "../lib/dates";
import { seed } from "../lib/seed";
import { demoRefusal } from "../lib/suite-demo";

async function main() {
  const refusal = demoRefusal(process.env);
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  const url = process.env.DATABASE_URL;
  let db: Db;
  if (url) {
    db = await (await import("../lib/db-postgres")).openPostgres(url);
  } else {
    const dir = process.env.PGLITE_DIR || path.join(process.cwd(), "data", "pg");
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    db = await (await import("../lib/db-pglite")).openPglite(dir);
  }
  await emptySchema(db);
  await createSchema(db);
  await transaction(db, async (t) => {
    await seed(t, manilaToday(), { demo: true });
    await setMeta(t, "initialised", "suite-demo");
  });
  console.log(`Schema "${schemaName()}" loaded with the suite demo data (fictional; agrees with the other five apps' demos).`);
  console.log(url ? "Target: hosted database." : "Target: local PGlite in data/pg. Stop the dev server before running this, then start it again.");
  process.exit(0);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Failed.");
  process.exit(1);
});
