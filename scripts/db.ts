// npm run db:reset  -> drop this app's schema and load the demo data again
// npm run db:empty  -> drop this app's schema and create the tables only
// Only the app's own schema (DB_SCHEMA, default "hr") is touched, never "public".
import fs from "node:fs";
import path from "node:path";
import { openPglite, openPostgres, resetSchema, schemaName } from "../lib/db-open";

async function main() {
  const mode = process.argv[2];
  if (mode !== "reset" && mode !== "empty") {
    console.error("Usage: tsx scripts/db.ts reset|empty");
    process.exit(1);
  }
  const schema = schemaName();
  const url = process.env.DATABASE_URL;
  if (url && process.env.ALLOW_REMOTE_RESET !== "1") {
    console.error(`Refusing to ${mode}: DATABASE_URL is set, so this would wipe the "${schema}" schema of a hosted database.`);
    console.error("If that is really what you want, run it again with ALLOW_REMOTE_RESET=1.");
    process.exit(1);
  }

  let where: string;
  let opened;
  if (url) {
    where = `the "${schema}" schema of the database in DATABASE_URL`;
    opened = await openPostgres(url, schema);
  } else {
    const dir = path.join(process.cwd(), "data", "pg");
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    where = `the local database in data/pg (schema "${schema}")`;
    opened = await openPglite(dir, schema);
  }
  await resetSchema(opened.db, schema, { seed: mode === "reset" });
  await opened.close();
  console.log(mode === "reset" ? `Reset with demo data: ${where}` : `Emptied, tables only: ${where}`);
  console.log("Start the server again if you stopped it.");
}

main().catch((error) => {
  // The error is not printed whole: it could carry connection details.
  console.error(`Database script failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
});
