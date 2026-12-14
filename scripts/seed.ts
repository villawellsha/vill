// npm run seed      -> wipe the store and load the demo data
// npm run db:empty  -> wipe the store and leave it empty (tables and default settings only)
import fs from "node:fs";
import path from "node:path";
import { openDatabase } from "../lib/db-core";
import { seed } from "../lib/seed";

const empty = process.argv[2] === "empty";
const file = process.env.STORE_DB_PATH || path.join(process.cwd(), "data", "store.db");
fs.mkdirSync(path.dirname(file), { recursive: true });
for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(file + suffix, { force: true });
const db = openDatabase(file);
if (!empty) seed(db);
db.close();
console.log(empty ? `Empty store created: ${file}` : `Store seeded with demo data: ${file}`);
