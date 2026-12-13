export const SCHEMA = `
CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  time_in TEXT NOT NULL,
  time_out TEXT NOT NULL,
  work_days TEXT NOT NULL DEFAULT '[1,2,3,4,5]',
  is_default INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS holidays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_no TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  middle_name TEXT,
  last_name TEXT NOT NULL,
  birth_date TEXT,
  email TEXT,
  mobile TEXT,
  address TEXT,
  position_id INTEGER NOT NULL REFERENCES positions(id),
  department_id INTEGER NOT NULL REFERENCES departments(id),
  schedule_id INTEGER NOT NULL REFERENCES schedules(id),
  date_hired TEXT NOT NULL,
  date_separated TEXT,
  employment_status TEXT NOT NULL CHECK (employment_status IN ('probationary','regular','resigned')),
  base_monthly_salary INTEGER NOT NULL DEFAULT 0,
  sss_no TEXT,
  philhealth_no TEXT,
  pagibig_no TEXT,
  tin TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  date TEXT NOT NULL,
  time_in TEXT,
  time_out TEXT,
  late_mins INTEGER NOT NULL DEFAULT 0,
  undertime_mins INTEGER,
  source TEXT NOT NULL CHECK (source IN ('manual','csv')),
  note TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (employee_id, date)
);
CREATE TABLE IF NOT EXISTS leave_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  annual_credits INTEGER,
  paid INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS leave_credits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  leave_type_id INTEGER NOT NULL REFERENCES leave_types(id),
  year INTEGER NOT NULL,
  credits INTEGER NOT NULL,
  UNIQUE (employee_id, leave_type_id, year)
);
CREATE TABLE IF NOT EXISTS leave_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  leave_type_id INTEGER NOT NULL REFERENCES leave_types(id),
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  days INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','denied','cancelled')),
  decision_note TEXT,
  filed_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE TABLE IF NOT EXISTS salary_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  effective_date TEXT NOT NULL,
  monthly_salary INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS position_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  effective_date TEXT NOT NULL,
  position_id INTEGER NOT NULL REFERENCES positions(id),
  department_id INTEGER NOT NULL REFERENCES departments(id),
  note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  file_name TEXT NOT NULL,
  note TEXT,
  added_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  summary TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(date);
CREATE INDEX IF NOT EXISTS idx_leave_emp_status ON leave_requests(employee_id, status);
CREATE INDEX IF NOT EXISTS idx_leave_dates ON leave_requests(date_from, date_to);
CREATE INDEX IF NOT EXISTS idx_employees_status ON employees(employment_status);
`;

/** Rows every database needs, even an "empty" one, so the app can run. */
export const BASE_SETTINGS = `
INSERT OR IGNORE INTO settings (key, value) VALUES ('company_name', 'Your Company');
INSERT OR IGNORE INTO settings (key, value) VALUES ('late_grace_mins', '0');
`;
