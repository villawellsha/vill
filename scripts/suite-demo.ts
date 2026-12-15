// npm run suite:demo -> placeholder data arranged for the six-app demo (SPEC-07 section 7):
// the usual 26 invented weeks, the suite's seven metrics, and the last completed
// week left for the automatic pull to fill. Refuses NODE_ENV=production always,
// and a DATABASE_URL unless ALLOW_REMOTE_RESET=1.
import { schemaName } from "../lib/db-core";
import { openFromEnv } from "../lib/db-open";
import { weekRangeLabel } from "../lib/kpi/weeks";
import { linkedSources, runPull, SOURCE_LABEL } from "../lib/pull";
import { demoRefusal, prepareDemo } from "../lib/suite-demo";
import { suiteDb } from "../lib/suite-db";
import { defineSuite } from "../lib/suite/suite";

async function main() {
  const refusal = demoRefusal();
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  const where = process.env.DATABASE_URL ? "hosted Postgres" : "local PGlite in data/pg/";
  const db = await openFromEnv();
  try {
    const demo = await prepareDemo(db);
    console.log(`Schema "${schemaName()}" reset with demo data (${where}): ${demo.weeks} placeholder weeks, 24 metrics.`);
    console.log(`Week of ${weekRangeLabel(demo.week)}: ${demo.cleared} automatic figures taken out, hand-typed costs kept. It is waiting for the pull.`);

    const suite = defineSuite({ app: "kpi", version: "demo", db: () => suiteDb(db) });
    const config = suite.runtime().config;
    if (linkedSources(config).length === 0 || !config.secret) {
      console.log("No pull was run: SUITE_SECRET and the SUITE_URL_* of the source apps are not set here.");
      console.log('Start the six apps, sign in as the Owner and press "Fetch now" on the entry page for that week.');
    } else {
      // The other apps must already be seeded and running for this to fill anything.
      const { outcomes } = await runPull(db, suite, demo.week);
      for (const o of outcomes) {
        console.log(o.status === "ok" ? `  ${SOURCE_LABEL[o.app]}: ${o.written} figures fetched.` : `  ${SOURCE_LABEL[o.app]}: nothing fetched (${o.reason}).`);
      }
      if (outcomes.some((o) => o.status === "failed")) console.log('Start the apps that did not answer, then press "Fetch now" on the entry page for that week.');
    }
  } finally {
    await db.close();
  }
  console.log("Stop the server before running this locally, and start it again afterwards.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Failed.");
  process.exit(1);
});
