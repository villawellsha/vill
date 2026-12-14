// npm run seed      -> wipe the database and load the villa's data with sample bookings
// npm run db:empty  -> wipe the database and create the tables only (to see the empty states)
import fs from "node:fs";
import path from "node:path";
import { openDatabase } from "../lib/db-core";
import { seed } from "../lib/seed";

const mode = process.argv[2];
if (mode !== "seed" && mode !== "empty") {
  console.error("Usage: tsx scripts/db.ts seed|empty");
  process.exit(1);
}

const file = process.env.VILLA_DB_PATH || path.join(process.cwd(), "data", "villa.db");
fs.mkdirSync(path.dirname(file), { recursive: true });
for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(file + suffix, { force: true });

const db = openDatabase(file);
if (mode === "seed") {
  const result = seed(db);
  console.log(`Seeded ${file}: ${result.packages} packages, ${result.bookings} bookings, ${result.blocks} blocks.`);
} else {
  console.log(`Empty database created: ${file}`);
}
db.close();
console.log("Restart the server if it is running.");
