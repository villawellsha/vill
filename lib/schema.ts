// Postgres. Every table lives in the app's own schema (see db-open.ts), never
// in `public`. Text columns use the "C" collation so that comparing and
// sorting dates, times and names is byte-wise on every server, whatever its
// locale. Ids are 32-bit so they arrive as plain numbers.
import { SUITE_SCHEMA } from "./suite/schema";

const T = `TEXT COLLATE "C"`;

export const SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS departments (
    id SERIAL PRIMARY KEY,
    name ${T} NOT NULL UNIQUE
  )`,
  `CREATE TABLE IF NOT EXISTS positions (
    id SERIAL PRIMARY KEY,
    title ${T} NOT NULL UNIQUE
  )`,
  `CREATE TABLE IF NOT EXISTS schedules (
    id SERIAL PRIMARY KEY,
    name ${T} NOT NULL,
    time_in ${T} NOT NULL,
    time_out ${T} NOT NULL,
    work_days ${T} NOT NULL DEFAULT '[1,2,3,4,5]',
    is_default INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS holidays (
    id SERIAL PRIMARY KEY,
    date ${T} NOT NULL UNIQUE,
    name ${T} NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS employees (
    id SERIAL PRIMARY KEY,
    employee_no ${T} NOT NULL UNIQUE,
    first_name ${T} NOT NULL,
    middle_name ${T},
    last_name ${T} NOT NULL,
    birth_date ${T},
    email ${T},
    mobile ${T},
    address ${T},
    position_id INTEGER NOT NULL REFERENCES positions(id),
    department_id INTEGER NOT NULL REFERENCES departments(id),
    schedule_id INTEGER NOT NULL REFERENCES schedules(id),
    date_hired ${T} NOT NULL,
    date_separated ${T},
    employment_status ${T} NOT NULL CHECK (employment_status IN ('probationary','regular','resigned')),
    base_monthly_salary INTEGER NOT NULL DEFAULT 0,
    sss_no ${T},
    philhealth_no ${T},
    pagibig_no ${T},
    tin ${T},
    created_at ${T} NOT NULL,
    updated_at ${T} NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS attendance (
    id SERIAL PRIMARY KEY,
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    date ${T} NOT NULL,
    time_in ${T},
    time_out ${T},
    late_mins INTEGER NOT NULL DEFAULT 0,
    undertime_mins INTEGER,
    source ${T} NOT NULL CHECK (source IN ('manual','csv')),
    note ${T},
    updated_at ${T} NOT NULL,
    UNIQUE (employee_id, date)
  )`,
  `CREATE TABLE IF NOT EXISTS leave_types (
    id SERIAL PRIMARY KEY,
    name ${T} NOT NULL UNIQUE,
    annual_credits INTEGER,
    paid INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE TABLE IF NOT EXISTS leave_credits (
    id SERIAL PRIMARY KEY,
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    leave_type_id INTEGER NOT NULL REFERENCES leave_types(id),
    year INTEGER NOT NULL,
    credits INTEGER NOT NULL,
    UNIQUE (employee_id, leave_type_id, year)
  )`,
  `CREATE TABLE IF NOT EXISTS leave_requests (
    id SERIAL PRIMARY KEY,
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    leave_type_id INTEGER NOT NULL REFERENCES leave_types(id),
    date_from ${T} NOT NULL,
    date_to ${T} NOT NULL,
    days INTEGER NOT NULL,
    reason ${T} NOT NULL,
    status ${T} NOT NULL CHECK (status IN ('pending','approved','denied','cancelled')),
    decision_note ${T},
    filed_at ${T} NOT NULL,
    decided_at ${T}
  )`,
  `CREATE TABLE IF NOT EXISTS salary_history (
    id SERIAL PRIMARY KEY,
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    effective_date ${T} NOT NULL,
    monthly_salary INTEGER NOT NULL,
    note ${T} NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS position_history (
    id SERIAL PRIMARY KEY,
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    effective_date ${T} NOT NULL,
    position_id INTEGER NOT NULL REFERENCES positions(id),
    department_id INTEGER NOT NULL REFERENCES departments(id),
    note ${T} NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS documents (
    id SERIAL PRIMARY KEY,
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    file_name ${T} NOT NULL,
    note ${T},
    added_at ${T} NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    key ${T} PRIMARY KEY,
    value ${T} NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS audit_log (
    id SERIAL PRIMARY KEY,
    at ${T} NOT NULL,
    action ${T} NOT NULL,
    entity ${T} NOT NULL,
    entity_id ${T},
    summary ${T} NOT NULL
  )`,
  // Login lockout lives in the database: a serverless host runs several copies of the app.
  `CREATE TABLE IF NOT EXISTS login_attempts (
    ip ${T} PRIMARY KEY,
    failures INTEGER NOT NULL DEFAULT 0,
    locked_until BIGINT NOT NULL DEFAULT 0
  )`,
  // One row, written when the schema is first created: its presence means "set up, do not seed again".
  `CREATE TABLE IF NOT EXISTS app_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    created_at ${T} NOT NULL,
    seeded INTEGER NOT NULL DEFAULT 0,
    schema_version INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(date)`,
  `CREATE INDEX IF NOT EXISTS idx_leave_emp_status ON leave_requests(employee_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_leave_dates ON leave_requests(date_from, date_to)`,
  `CREATE INDEX IF NOT EXISTS idx_employees_status ON employees(employment_status)`,
  // The suite kit's own tables (SPEC-07): queue, inbox, used tokens, remembered answers, last checks.
  ...SUITE_SCHEMA,
];

/** Rows every database needs, even an "empty" one, so the app can run. */
export const BASE_SETTINGS: string[] = [
  `INSERT INTO settings (key, value) VALUES ('company_name', 'Your Company') ON CONFLICT (key) DO NOTHING`,
  `INSERT INTO settings (key, value) VALUES ('late_grace_mins', '0') ON CONFLICT (key) DO NOTHING`,
];
