import { resetSchema, writeTx, type Db } from "./db-core";
import { addWeeks, manilaDate, mondayOf } from "./kpi/weeks";
import { METRIC_SOURCE } from "./metric-defs";
import { ensureSuiteMetrics } from "./pull";
import { seed, SEED_WEEKS } from "./seed";

// `npm run suite:demo` (SPEC-07 section 7): the dashboard's demo data arranged
// so that, once the other five demos are seeded and one pull has run, the last
// completed week is filled automatically. Everything stays invented placeholder data.

type Env = Record<string, string | undefined>;

/** Why the script must not run, or null. Production is refused always; a hosted database unless explicitly allowed. */
export function demoRefusal(env: Env = process.env): string | null {
  if (env.NODE_ENV === "production") return "Refusing: NODE_ENV is production. suite:demo replaces the data with placeholders and never runs in production.";
  if (env.DATABASE_URL && env.ALLOW_REMOTE_RESET !== "1") {
    return "Refusing: DATABASE_URL is set, so this would replace the hosted database's data. Set ALLOW_REMOTE_RESET=1 if that is really what you want.";
  }
  return null;
}

/**
 * Empties the app's schema, loads the usual 26 placeholder weeks, adds the
 * suite's seven metrics, then takes out the last completed week's values for
 * every automatic metric. That week is left with only its hand-typed costs,
 * waiting for the pull. Earlier weeks keep their typed values (history is not
 * back-filled, assumption 12).
 */
export async function prepareDemo(db: Db, today: string = manilaDate()): Promise<{ week: string; weeks: number; cleared: number }> {
  await resetSchema(db);
  await seed(db, today);
  await ensureSuiteMetrics(db, null);
  const week = addWeeks(mondayOf(today), -1);
  const cleared = await writeTx(db, async (t) => {
    const keys = Object.keys(METRIC_SOURCE);
    const placeholders = keys.map((_, i) => `$${i + 2}`).join(", ");
    const sql = `delete from entries where week_start = $1 and metric_id in (select id from metrics where key in (${placeholders}))`;
    return (await t.run(sql, [week, ...keys])).rowCount;
  });
  return { week, weeks: SEED_WEEKS, cleared };
}
