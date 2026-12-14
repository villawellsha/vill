import { insert, run, type Db } from "@/lib/db-core";
import { ensureSchema, openPglite, resetSchema } from "@/lib/db-open";

// July 2026: the 1st is a Wednesday. Mon 6, Fri 10, Sat 11, Sun 12, Mon 13.
export const TODAY = "2026-07-15";

const SCHEMA = "hr";
// One in-memory Postgres (PGlite) per test file; each test starts from a freshly created schema.
let shared: Promise<Db> | undefined;

/** An empty database: tables and base settings only, no demo data. */
export async function testDb(): Promise<Db> {
  if (!shared) {
    shared = openPglite(null, SCHEMA).then((opened) => opened.db);
    const db = await shared;
    await ensureSchema(db, SCHEMA, { seed: false });
    return db;
  }
  const db = await shared;
  await resetSchema(db, SCHEMA, { seed: false });
  return db;
}

export type Fixture = {
  db: Db;
  regular: number; // schedule id: Mon to Fri, 09:00 to 18:00
  early: number; // schedule id: Mon to Sat, 07:00 to 16:00
  vacation: number;
  sick: number;
  unpaid: number;
  addEmployee: (over?: Partial<{ no: string; schedule: number; hired: string; separated: string | null; status: string; first: string; last: string; salary: number }>) => Promise<number>;
};

export async function fixture(): Promise<Fixture> {
  const db = await testDb();
  await run(db, "INSERT INTO departments (name) VALUES ('Operations')");
  await run(db, "INSERT INTO positions (title) VALUES ('Associate')");
  const regular = await insert(db, "INSERT INTO schedules (name, time_in, time_out, work_days, is_default) VALUES ('Regular', '09:00', '18:00', '[1,2,3,4,5]', 1) RETURNING id");
  const early = await insert(db, "INSERT INTO schedules (name, time_in, time_out, work_days, is_default) VALUES ('Early', '07:00', '16:00', '[1,2,3,4,5,6]', 0) RETURNING id");
  const vacation = await insert(db, "INSERT INTO leave_types (name, annual_credits, paid, active) VALUES ('Vacation Leave', 15, 1, 1) RETURNING id");
  const sick = await insert(db, "INSERT INTO leave_types (name, annual_credits, paid, active) VALUES ('Sick Leave', 15, 1, 1) RETURNING id");
  const unpaid = await insert(db, "INSERT INTO leave_types (name, annual_credits, paid, active) VALUES ('Leave without pay', NULL, 0, 1) RETURNING id");
  let counter = 0;
  const addEmployee: Fixture["addEmployee"] = async (over = {}) => {
    counter += 1;
    const o = { no: `E${String(counter).padStart(3, "0")}`, schedule: regular, hired: "2025-01-06", separated: null, status: "regular", first: "Test", last: `Person${counter}`, salary: 2500000, ...over };
    const id = await insert(
      db,
      `INSERT INTO employees (employee_no, first_name, last_name, position_id, department_id, schedule_id, date_hired, date_separated,
         employment_status, base_monthly_salary, created_at, updated_at) VALUES ($1, $2, $3, 1, 1, $4, $5, $6, $7, $8, 'now', 'now') RETURNING id`,
      o.no, o.first, o.last, o.schedule, o.hired, o.separated, o.separated ? "resigned" : o.status, o.salary,
    );
    await run(db, "INSERT INTO salary_history (employee_id, effective_date, monthly_salary, note) VALUES ($1, $2, $3, 'Starting salary')", id, o.hired, o.salary);
    return id;
  };
  return { db, regular, early, vacation, sick, unpaid, addEmployee };
}

export const addHoliday = (db: Db, date: string, name = "Holiday") => run(db, "INSERT INTO holidays (date, name) VALUES ($1, $2)", date, name);
