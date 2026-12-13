import { openDatabase, run, type Db } from "@/lib/db-core";

// July 2026: the 1st is a Wednesday. Mon 6, Fri 10, Sat 11, Sun 12, Mon 13.
export const TODAY = "2026-07-15";

export type Fixture = {
  db: Db;
  regular: number; // schedule id: Mon to Fri, 09:00 to 18:00
  early: number; // schedule id: Mon to Sat, 07:00 to 16:00
  vacation: number;
  sick: number;
  unpaid: number;
  addEmployee: (over?: Partial<{ no: string; schedule: number; hired: string; separated: string | null; status: string; first: string; last: string; salary: number }>) => number;
};

export function fixture(): Fixture {
  const db = openDatabase(":memory:");
  run(db, "INSERT INTO departments (name) VALUES ('Operations')");
  run(db, "INSERT INTO positions (title) VALUES ('Associate')");
  const regular = run(db, "INSERT INTO schedules (name, time_in, time_out, work_days, is_default) VALUES ('Regular', '09:00', '18:00', '[1,2,3,4,5]', 1)").id;
  const early = run(db, "INSERT INTO schedules (name, time_in, time_out, work_days, is_default) VALUES ('Early', '07:00', '16:00', '[1,2,3,4,5,6]', 0)").id;
  const vacation = run(db, "INSERT INTO leave_types (name, annual_credits, paid, active) VALUES ('Vacation Leave', 15, 1, 1)").id;
  const sick = run(db, "INSERT INTO leave_types (name, annual_credits, paid, active) VALUES ('Sick Leave', 15, 1, 1)").id;
  const unpaid = run(db, "INSERT INTO leave_types (name, annual_credits, paid, active) VALUES ('Leave without pay', NULL, 0, 1)").id;
  let counter = 0;
  const addEmployee: Fixture["addEmployee"] = (over = {}) => {
    counter += 1;
    const o = { no: `E${String(counter).padStart(3, "0")}`, schedule: regular, hired: "2025-01-06", separated: null, status: "regular", first: "Test", last: `Person${counter}`, salary: 2500000, ...over };
    const id = run(
      db,
      `INSERT INTO employees (employee_no, first_name, last_name, position_id, department_id, schedule_id, date_hired, date_separated,
         employment_status, base_monthly_salary, created_at, updated_at) VALUES (?, ?, ?, 1, 1, ?, ?, ?, ?, ?, 'now', 'now')`,
      o.no, o.first, o.last, o.schedule, o.hired, o.separated, o.separated ? "resigned" : o.status, o.salary,
    ).id;
    run(db, "INSERT INTO salary_history (employee_id, effective_date, monthly_salary, note) VALUES (?, ?, ?, 'Starting salary')", id, o.hired, o.salary);
    return id;
  };
  return { db, regular, early, vacation, sick, unpaid, addEmployee };
}

export const addHoliday = (db: Db, date: string, name = "Holiday") => run(db, "INSERT INTO holidays (date, name) VALUES (?, ?)", date, name);
