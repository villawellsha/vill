// npm run suite:demo  -> demo data that agrees with the other suite apps' demos (SPEC-07 section 7).
// Local PGlite by default. Never runs with NODE_ENV=production; touches a hosted
// database (DATABASE_URL) only with ALLOW_REMOTE_RESET=1. Only this app's own schema is emptied.
import fs from "node:fs";
import path from "node:path";
import { openPglite, openPostgres, schemaName } from "../lib/db-open";
import { demoRefusal, loadSuiteDemo } from "../lib/suite-demo";

async function main() {
  const refusal = demoRefusal(process.env);
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  const schema = schemaName();
  const url = process.env.DATABASE_URL;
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
  const demo = await loadSuiteDemo(opened.db, schema);
  await opened.close();

  // Only what the other apps are allowed to see is printed: no salary, no ID number.
  console.log(`Suite demo data loaded: ${where}`);
  console.log(`\nStaff the other apps will see (${demo.staff.length}, all fictional):`);
  for (const s of demo.staff) console.log(`  ${s.employee_no}  ${s.display_name.padEnd(16)} ${s.department} · ${s.position}`);
  console.log(`\nLauncher line: ${demo.summary || "(nothing waiting)"}`);
  const v = demo.week.values;
  console.log(`Week of ${demo.week.week}: attendance ${v.attendance_pct ?? "not available"}%, late arrivals ${v.late_count ?? "not available"}`);
  console.log("\nStart the server again if you stopped it.");
}

main().catch((error) => {
  // The error is not printed whole: it could carry connection details.
  console.error(`Suite demo failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
});
