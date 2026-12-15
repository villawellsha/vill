// npm run suite:demo -> the demo seed, adjusted so the six Villa Wellsha demo
// databases agree with each other (SPEC-07 section 7): three shop variants
// linked to three seeded inventory items with equal quantities.
//
// Fictional data only. Never runs in production, and never against a hosted
// database unless ALLOW_REMOTE_RESET=1 says so. Stop the app first when using
// the local PGlite database: only one process may open it.
import { openFromEnv } from "../lib/db-open";
import { resetSchema } from "../lib/schema";
import { SUITE_DEMO_VARIANTS, suiteDemo } from "../lib/suite-demo";

async function main() {
  if (process.env.NODE_ENV === "production") {
    console.error("Refusing to load demo data: NODE_ENV is production.");
    process.exit(1);
  }
  if (process.env.DATABASE_URL && process.env.ALLOW_REMOTE_RESET !== "1") {
    console.error("Refusing to wipe the hosted database. DATABASE_URL is set; run again with ALLOW_REMOTE_RESET=1 if you really mean it.");
    process.exit(1);
  }
  const opened = await openFromEnv();
  try {
    await resetSchema(opened.db, opened.schema);
    await suiteDemo(opened.db);
  } finally {
    await opened.close();
  }
  console.log(`Suite demo data loaded: ${opened.where}`);
  console.log(`Linked to inventory: ${SUITE_DEMO_VARIANTS.map((v) => `${v.sku} (${v.stock})`).join(", ")}`);
}

main().catch((error) => {
  console.error(`Suite demo failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
});
