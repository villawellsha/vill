// npm run db:reset  -> delete the database and load the 26 weeks of placeholder data again
// npm run db:empty  -> delete the database and create the tables and metric definitions only
import fs from "node:fs";
import path from "node:path";
import { openDatabase } from "../lib/db-core";
import { seed } from "../lib/seed";

const mode = process.argv[2];
if (mode !== "reset" && mode !== "empty") {
  console.error("Usage: tsx scripts/db.ts reset|empty");
  process.exit(1);
}

const file = process.env.KPI_DB_PATH || path.join(process.cwd(), "data", "kpi.db");
fs.mkdirSync(path.dirname(file), { recursive: true });
for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(file + suffix, { force: true });

const db = openDatabase(file);
if (mode === "reset") {
  const result = seed(db);
  console.log(`Database reset with placeholder data: ${file}`);
  console.log(`${result.weeks.length} weeks, ${result.weeks[0]} to ${result.weeks[result.weeks.length - 1]}.`);
} else {
  console.log(`Empty database created (metric definitions only, no entries): ${file}`);
}
db.close();
console.log("Restart the server if it is running.");
