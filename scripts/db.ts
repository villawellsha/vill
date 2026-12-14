// npm run db:reset  -> drop this app's tables, recreate them and load the placeholder data
// npm run db:empty  -> drop this app's tables and recreate them empty
// The schema itself is never dropped.
// Only the app's own schema (DB_SCHEMA, default "stock") is touched.
import fs from "node:fs";
import path from "node:path";
import { createSchema, emptySchema, schemaName, setMeta, transaction, type Db } from "../lib/db-core";
import { seed } from "../lib/seed";

async function main() {
  const mode = process.argv[2];
  if (mode !== "reset" && mode !== "empty") {
    console.error("Usage: tsx scripts/db.ts reset|empty");
    process.exit(1);
  }
  const url = process.env.DATABASE_URL;
  if (url && process.env.ALLOW_REMOTE_RESET !== "1") {
    console.error(
      `Refusing to ${mode} a hosted database. DATABASE_URL is set, so this would wipe the "${schemaName()}" schema there.\n` +
        "If that is really what you want, run it again with ALLOW_REMOTE_RESET=1.",
    );
    process.exit(1);
  }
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
    if (mode === "reset") await seed(t);
    await setMeta(t, "initialised", mode === "reset" ? "seed" : "empty");
  });
  console.log(mode === "reset" ? `Schema "${schemaName()}" reset with placeholder data.` : `Schema "${schemaName()}" recreated empty.`);
  console.log(url ? "Target: hosted database." : "Target: local PGlite in data/pg. Stop the dev server before running this, then start it again.");
  process.exit(0);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Failed.");
  process.exit(1);
});
