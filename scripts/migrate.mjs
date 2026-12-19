// Applies supabase/migrations/*.sql to the hosted database, in file-name order,
// each file once, each in its own transaction. Run by the Vercel build
// (`vercel-build`) for production deployments, as the app's own database role.
//
// It does nothing when DATABASE_URL is unset, so local builds are unaffected.
// A failing migration fails the build, and the previous deployment stays live.
//
// Files recorded in rentals.schema_migrations are skipped. Two files need more
// rights than the app's role has (triggers on auth.users, storage policies) and
// were applied by the project owner; they are recorded there already.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  console.log("migrate: DATABASE_URL is not set, nothing to do.");
  process.exit(0);
}
if (process.env.VERCEL && process.env.VERCEL_ENV !== "production") {
  console.log("migrate: not a production deployment, nothing to do.");
  process.exit(0);
}

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "supabase", "migrations");
const files = readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();

const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });

try {
  const done = new Set((await sql`select name from rentals.schema_migrations`).map((r) => r.name));
  let applied = 0;
  for (const file of files) {
    if (done.has(file)) continue;
    const text = readFileSync(join(dir, file), "utf8");
    await sql.begin(async (tx) => {
      // One runner at a time; a second build waits, then finds the row and skips.
      await tx`select pg_advisory_xact_lock(hashtext('rentals.schema_migrations'))`;
      const again = await tx`select 1 from rentals.schema_migrations where name = ${file}`;
      if (again.length > 0) return;
      await tx.unsafe(text);
      await tx`insert into rentals.schema_migrations (name) values (${file})`;
      applied += 1;
      console.log(`migrate: applied ${file}`);
    });
  }
  // Tell the API layer about new tables and functions.
  if (applied > 0) await sql`notify pgrst, 'reload schema'`;
  console.log(`migrate: ${applied} applied, ${files.length - applied} already in place.`);
} catch (error) {
  // The message names the statement that failed; it carries no row data.
  console.error("migrate: failed.", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
