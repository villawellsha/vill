// npm run suite:demo -> wipe this app's tables and load the demo data that agrees with the other
// five apps' demos (SPEC-07 section 7). Local PGlite by default. Never runs with NODE_ENV=production,
// and refuses a DATABASE_URL unless ALLOW_REMOTE_RESET=1.
import fs from "node:fs";
import path from "node:path";
import { schemaName } from "../lib/db-core";
import { pgliteDb, postgresDb } from "../lib/pg";
import { DEMO_STAFF, demoRefusal, seedDemo } from "../lib/suite-demo";

async function main() {
  const refusal = demoRefusal(process.env);
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  const remote = Boolean(process.env.DATABASE_URL);
  const dir = path.join(process.cwd(), "data", "pg");
  if (!remote) fs.mkdirSync(dir, { recursive: true });
  const db = remote ? await postgresDb(process.env.DATABASE_URL!) : await pgliteDb(dir);
  const result = await seedDemo(db);
  const where = remote ? `the hosted database, schema "${schemaName()}"` : `data/pg, schema "${schemaName()}"`;
  console.log(`Suite demo loaded into ${where}: ${result.packages} packages, ${result.bookings} bookings, ${result.blocks} blocks, ${result.enquiries} enquiries.`);
  console.log(`Staff bookings carry HR's fictional staff: ${DEMO_STAFF.join(", ")}`);
  console.log("Bookings the inventory demo refers to (code, date, status):");
  const rows = await db.all<{ code: string; event_date: string; status: string }>("select code, event_date, status from bookings where status <> 'pending' order by id");
  for (const row of rows) console.log(`  ${row.code}  ${row.event_date}  ${row.status}`);
  console.log("Run the other apps' demos on the same day: the codes depend on today's date.");
  await db.close();
  if (!remote) console.log("The local database is used by one process at a time: stop the server before running this, then start it again.");
}

main().catch((error) => {
  console.error(`Failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
});
