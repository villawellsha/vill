// npm run db:reset  -> delete the database and load the demo data again
// npm run db:empty  -> delete the database and create the tables only
import fs from "node:fs";
import path from "node:path";
import { openDatabase } from "../lib/db-core";
import { seed } from "../lib/seed";

const mode = process.argv[2];
if (mode !== "reset" && mode !== "empty") {
  console.error("Usage: tsx scripts/db.ts reset|empty");
  process.exit(1);
}

const file = process.env.HRIS_DB_PATH || path.join(process.cwd(), "data", "hris.db");
fs.mkdirSync(path.dirname(file), { recursive: true });
for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(file + suffix, { force: true });

const db = openDatabase(file);
if (mode === "reset") seed(db);
db.close();
console.log(mode === "reset" ? `Database reset with demo data: ${file}` : `Empty database created: ${file}`);
console.log("Restart the dev server if it is running.");
