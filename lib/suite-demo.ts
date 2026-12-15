// `npm run suite:demo` (SPEC-07 section 7, SUITE-NOTES section 9): puts this
// app's demo data in the state the other five demo databases expect. The HR
// system is where the fictional staff come from, so its part is small: load
// the demo employees afresh (relative to today, so the last completed week has
// attendance to report) under the villa's name. All of it is made up.
import { setSetting, transaction, type Db } from "./db-core";
import { resetSchema } from "./db-open";
import { addDays, dayOfWeek, manilaToday } from "./dates";
import { staffList, summaryLine, weekKpi, type StaffEntry, type WeekKpi } from "./suite-data";

export const DEMO_COMPANY = "Villa Wellsha Events and Staycation";

/** Why the demo may not run with these settings, or null when it may. */
export function demoRefusal(env: Record<string, string | undefined>): string | null {
  if (env.NODE_ENV === "production") return "Refusing to load demo data: NODE_ENV is production. This is never allowed.";
  if (env.DATABASE_URL && env.ALLOW_REMOTE_RESET !== "1") {
    return "Refusing to load demo data: DATABASE_URL is set, so this would wipe the HR schema of a hosted database. If that is really what you want, run it again with ALLOW_REMOTE_RESET=1.";
  }
  return null;
}

/** The Monday of the last week that has fully ended before `today`. */
export function lastCompletedWeek(today: string): string {
  const sinceMonday = (dayOfWeek(today) + 6) % 7;
  return addDays(today, -sinceMonday - 7);
}

export type DemoResult = { staff: StaffEntry[]; summary: string; week: WeekKpi };

/** Empties this app's own schema, loads the demo data and returns what the neighbours will see. */
export async function loadSuiteDemo(db: Db, schema: string, today: string = manilaToday()): Promise<DemoResult> {
  await resetSchema(db, schema, { seed: true, today });
  await transaction(db, (tx) => setSetting(tx, "company_name", DEMO_COMPANY));
  return { staff: await staffList(db), summary: await summaryLine(db), week: await weekKpi(db, lastCompletedWeek(today), today) };
}
