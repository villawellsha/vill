import { z } from "zod";
import { all, audit, get, run, RuleError, transaction, type Db } from "./db-core";
import { manilaToday } from "./dates";
import { govIdWarning } from "./format";
import { dateField, digitsField, idField, optionalDate, optionalText, pesoField, requiredText } from "./zod-helpers";

export type Employee = {
  id: number;
  employee_no: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  birth_date: string | null;
  email: string | null;
  mobile: string | null;
  address: string | null;
  position_id: number;
  department_id: number;
  schedule_id: number;
  date_hired: string;
  date_separated: string | null;
  employment_status: "probationary" | "regular" | "resigned";
  base_monthly_salary: number;
  sss_no: string | null;
  philhealth_no: string | null;
  pagibig_no: string | null;
  tin: string | null;
  created_at: string;
  updated_at: string;
  position_title: string;
  department_name: string;
  schedule_name: string;
};

const SELECT = `
  SELECT e.*, p.title AS position_title, d.name AS department_name, s.name AS schedule_name
  FROM employees e
  JOIN positions p ON p.id = e.position_id
  JOIN departments d ON d.id = e.department_id
  JOIN schedules s ON s.id = e.schedule_id`;

export const SORTS = {
  employee_no: "e.employee_no",
  name: "e.last_name COLLATE NOCASE, e.first_name COLLATE NOCASE",
  position: "p.title COLLATE NOCASE",
  department: "d.name COLLATE NOCASE",
  status: "e.employment_status",
  date_hired: "e.date_hired",
} as const;
export type SortKey = keyof typeof SORTS;

export type EmployeeFilter = {
  q?: string;
  departmentId?: number;
  /** "active" (the default) hides resigned employees. */
  status?: "active" | "all" | "probationary" | "regular" | "resigned";
  sort?: SortKey;
  dir?: "asc" | "desc";
};

export function listEmployees(db: Db, filter: EmployeeFilter = {}): Employee[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  const status = filter.status ?? "active";
  if (status === "active") where.push("e.employment_status <> 'resigned'");
  else if (status !== "all") {
    where.push("e.employment_status = ?");
    params.push(status);
  }
  if (filter.departmentId) {
    where.push("e.department_id = ?");
    params.push(filter.departmentId);
  }
  if (filter.q?.trim()) {
    where.push("(e.first_name || ' ' || e.last_name LIKE ? OR e.last_name || ', ' || e.first_name LIKE ? OR e.employee_no LIKE ?)");
    const like = `%${filter.q.trim().replace(/[%_]/g, "")}%`;
    params.push(like, like, like);
  }
  const dir = filter.dir === "desc" ? "DESC" : "ASC";
  const order = SORTS[filter.sort ?? "name"].split(", ").map((c) => `${c} ${dir}`).join(", ");
  return all<Employee>(db, `${SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${order}, e.id`, ...params);
}

export function getEmployee(db: Db, id: number): Employee | undefined {
  return get<Employee>(db, `${SELECT} WHERE e.id = ?`, id);
}

/** Suggests the number after the highest one in use, keeping its prefix and width. */
export function nextEmployeeNo(db: Db): string {
  const rows = all<{ employee_no: string }>(db, "SELECT employee_no FROM employees");
  let best: { prefix: string; n: number; width: number } | null = null;
  for (const { employee_no } of rows) {
    const match = employee_no.match(/^(.*?)(\d+)$/);
    if (!match) continue;
    const n = Number(match[2]);
    if (!best || n > best.n) best = { prefix: match[1], n, width: match[2].length };
  }
  if (!best) return "EMP-0001";
  return `${best.prefix}${String(best.n + 1).padStart(best.width, "0")}`;
}

const personal = {
  employee_no: requiredText("Employee number", 30),
  first_name: requiredText("First name", 80),
  middle_name: optionalText("Middle name", 80),
  last_name: requiredText("Last name", 80),
  birth_date: optionalDate("Birth date"),
  email: optionalText("Email", 120).refine((v) => v === null || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), "Enter a valid email address."),
  mobile: optionalText("Mobile", 30),
  address: optionalText("Address", 300),
  sss_no: digitsField(),
  philhealth_no: digitsField(),
  pagibig_no: digitsField(),
  tin: digitsField(),
};

const employment = {
  schedule_id: idField("schedule"),
  date_hired: dateField("Date hired"),
  date_separated: optionalDate("Separation date"),
  employment_status: z.enum(["probationary", "regular", "resigned"], { message: "Choose an employment status." }),
};

export const detailsSchema = z.object(personal);
export const employmentSchema = z.object(employment);
export const createSchema = z.object({
  ...personal,
  ...employment,
  position_id: idField("position"),
  department_id: idField("department"),
  base_monthly_salary: pesoField("Monthly salary"),
});

export type DetailsInput = z.infer<typeof detailsSchema>;
export type EmploymentInput = z.infer<typeof employmentSchema>;
export type CreateInput = z.infer<typeof createSchema>;

export function govWarnings(input: Pick<DetailsInput, "sss_no" | "philhealth_no" | "pagibig_no" | "tin">): string[] {
  return [
    govIdWarning("sss", input.sss_no),
    govIdWarning("philhealth", input.philhealth_no),
    govIdWarning("pagibig", input.pagibig_no),
    govIdWarning("tin", input.tin),
  ].filter((w): w is string => w !== null);
}

function checkEmployment(input: EmploymentInput): EmploymentInput {
  if (input.employment_status === "resigned" && !input.date_separated) {
    throw new RuleError("A resigned employee needs a separation date.");
  }
  if (input.date_separated && input.date_separated < input.date_hired) {
    throw new RuleError("The separation date cannot be before the date hired.");
  }
  // A separation date only makes sense for someone who has resigned.
  return input.employment_status === "resigned" ? input : { ...input, date_separated: null };
}

function checkUniqueNo(db: Db, employeeNo: string, exceptId = 0) {
  const taken = get<{ id: number }>(db, "SELECT id FROM employees WHERE employee_no = ? AND id <> ?", employeeNo, exceptId);
  if (taken) throw new RuleError(`Employee number ${employeeNo} is already in use.`);
}

function mustExist(db: Db, table: "positions" | "departments" | "schedules", id: number, label: string) {
  if (!get(db, `SELECT id FROM ${table} WHERE id = ?`, id)) throw new RuleError(`That ${label} no longer exists.`);
}

export function createEmployee(db: Db, raw: CreateInput): { id: number; warnings: string[] } {
  const input = { ...raw, ...checkEmployment(raw) };
  return transaction(db, () => {
    checkUniqueNo(db, input.employee_no);
    mustExist(db, "positions", input.position_id, "position");
    mustExist(db, "departments", input.department_id, "department");
    mustExist(db, "schedules", input.schedule_id, "schedule");
    const now = new Date().toISOString();
    const { id } = run(
      db,
      `INSERT INTO employees (employee_no, first_name, middle_name, last_name, birth_date, email, mobile, address,
         position_id, department_id, schedule_id, date_hired, date_separated, employment_status, base_monthly_salary,
         sss_no, philhealth_no, pagibig_no, tin, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      input.employee_no, input.first_name, input.middle_name, input.last_name, input.birth_date, input.email, input.mobile, input.address,
      input.position_id, input.department_id, input.schedule_id, input.date_hired, input.date_separated, input.employment_status,
      input.base_monthly_salary, input.sss_no, input.philhealth_no, input.pagibig_no, input.tin, now, now,
    );
    run(db, "INSERT INTO salary_history (employee_id, effective_date, monthly_salary, note) VALUES (?, ?, ?, 'Starting salary')", id, input.date_hired, input.base_monthly_salary);
    run(db, "INSERT INTO position_history (employee_id, effective_date, position_id, department_id, note) VALUES (?, ?, ?, ?, 'Hired')", id, input.date_hired, input.position_id, input.department_id);
    audit(db, "create", "employee", id, `Added employee ${input.employee_no} ${input.first_name} ${input.last_name}`);
    return { id, warnings: govWarnings(input) };
  });
}

export function updateDetails(db: Db, id: number, input: DetailsInput): { warnings: string[] } {
  return transaction(db, () => {
    if (!getEmployee(db, id)) throw new RuleError("That employee no longer exists.");
    checkUniqueNo(db, input.employee_no, id);
    run(
      db,
      `UPDATE employees SET employee_no = ?, first_name = ?, middle_name = ?, last_name = ?, birth_date = ?, email = ?, mobile = ?,
         address = ?, sss_no = ?, philhealth_no = ?, pagibig_no = ?, tin = ?, updated_at = ? WHERE id = ?`,
      input.employee_no, input.first_name, input.middle_name, input.last_name, input.birth_date, input.email, input.mobile,
      input.address, input.sss_no, input.philhealth_no, input.pagibig_no, input.tin, new Date().toISOString(), id,
    );
    audit(db, "edit", "employee", id, `Edited details of ${input.employee_no}`);
    return { warnings: govWarnings(input) };
  });
}

export function updateEmployment(db: Db, id: number, raw: EmploymentInput): void {
  const input = checkEmployment(raw);
  transaction(db, () => {
    const employee = getEmployee(db, id);
    if (!employee) throw new RuleError("That employee no longer exists.");
    mustExist(db, "schedules", input.schedule_id, "schedule");
    run(
      db,
      "UPDATE employees SET schedule_id = ?, date_hired = ?, date_separated = ?, employment_status = ?, updated_at = ? WHERE id = ?",
      input.schedule_id, input.date_hired, input.date_separated, input.employment_status, new Date().toISOString(), id,
    );
    const what = input.employment_status === "resigned" ? `marked resigned effective ${input.date_separated}` : `status ${input.employment_status}`;
    audit(db, "edit", "employee", id, `Edited employment of ${employee.employee_no}: ${what}`);
  });
}

// ── Salary and position history ─────────────────────────────────────────────

export type SalaryEntry = { id: number; effective_date: string; monthly_salary: number; note: string };
export type PositionEntry = { id: number; effective_date: string; position_title: string; department_name: string; note: string };

export function salaryHistory(db: Db, employeeId: number): SalaryEntry[] {
  return all<SalaryEntry>(db, "SELECT id, effective_date, monthly_salary, note FROM salary_history WHERE employee_id = ? ORDER BY effective_date DESC, id DESC", employeeId);
}

export function positionHistory(db: Db, employeeId: number): PositionEntry[] {
  return all<PositionEntry>(
    db,
    `SELECT h.id, h.effective_date, p.title AS position_title, d.name AS department_name, h.note
     FROM position_history h JOIN positions p ON p.id = h.position_id JOIN departments d ON d.id = h.department_id
     WHERE h.employee_id = ? ORDER BY h.effective_date DESC, h.id DESC`,
    employeeId,
  );
}

export const salaryEntrySchema = z.object({
  effective_date: dateField("Effective date"),
  monthly_salary: pesoField("Monthly salary"),
  note: optionalText("Note", 200),
});

export const positionEntrySchema = z.object({
  effective_date: dateField("Effective date"),
  position_id: idField("position"),
  department_id: idField("department"),
  note: optionalText("Note", 200),
});

/** The salary in effect on a date, from the history. */
export function salaryOn(db: Db, employeeId: number, date: string): number | null {
  return (
    get<{ monthly_salary: number }>(
      db,
      "SELECT monthly_salary FROM salary_history WHERE employee_id = ? AND effective_date <= ? ORDER BY effective_date DESC, id DESC LIMIT 1",
      employeeId,
      date,
    )?.monthly_salary ?? null
  );
}

export function addSalaryEntry(db: Db, employeeId: number, input: z.infer<typeof salaryEntrySchema>, today = manilaToday()): void {
  transaction(db, () => {
    const employee = getEmployee(db, employeeId);
    if (!employee) throw new RuleError("That employee no longer exists.");
    run(db, "INSERT INTO salary_history (employee_id, effective_date, monthly_salary, note) VALUES (?, ?, ?, ?)", employeeId, input.effective_date, input.monthly_salary, input.note ?? "");
    // The employee's current salary follows the latest entry effective today or earlier.
    const current = salaryOn(db, employeeId, today);
    if (current !== null) run(db, "UPDATE employees SET base_monthly_salary = ?, updated_at = ? WHERE id = ?", current, new Date().toISOString(), employeeId);
    // The amount is deliberately left out of the audit summary.
    audit(db, "create", "salary_history", employeeId, `Added a salary entry for ${employee.employee_no} effective ${input.effective_date}`);
  });
}

export function addPositionEntry(db: Db, employeeId: number, input: z.infer<typeof positionEntrySchema>, today = manilaToday()): void {
  transaction(db, () => {
    const employee = getEmployee(db, employeeId);
    if (!employee) throw new RuleError("That employee no longer exists.");
    mustExist(db, "positions", input.position_id, "position");
    mustExist(db, "departments", input.department_id, "department");
    run(db, "INSERT INTO position_history (employee_id, effective_date, position_id, department_id, note) VALUES (?, ?, ?, ?, ?)", employeeId, input.effective_date, input.position_id, input.department_id, input.note ?? "");
    const current = get<{ position_id: number; department_id: number }>(
      db,
      "SELECT position_id, department_id FROM position_history WHERE employee_id = ? AND effective_date <= ? ORDER BY effective_date DESC, id DESC LIMIT 1",
      employeeId,
      today,
    );
    if (current) run(db, "UPDATE employees SET position_id = ?, department_id = ?, updated_at = ? WHERE id = ?", current.position_id, current.department_id, new Date().toISOString(), employeeId);
    audit(db, "create", "position_history", employeeId, `Added a position entry for ${employee.employee_no} effective ${input.effective_date}`);
  });
}

// ── Documents (names only) ──────────────────────────────────────────────────

export type DocumentRow = { id: number; file_name: string; note: string | null; added_at: string };

export const documentSchema = z.object({ file_name: requiredText("File name", 200), note: optionalText("Note", 300) });

export function listDocuments(db: Db, employeeId: number): DocumentRow[] {
  return all<DocumentRow>(db, "SELECT id, file_name, note, added_at FROM documents WHERE employee_id = ? ORDER BY added_at DESC, id DESC", employeeId);
}

export function addDocument(db: Db, employeeId: number, input: z.infer<typeof documentSchema>): void {
  if (!getEmployee(db, employeeId)) throw new RuleError("That employee no longer exists.");
  const { id } = run(db, "INSERT INTO documents (employee_id, file_name, note, added_at) VALUES (?, ?, ?, ?)", employeeId, input.file_name, input.note, new Date().toISOString());
  audit(db, "create", "document", id, `Listed document "${input.file_name}"`);
}

export function removeDocument(db: Db, employeeId: number, documentId: number): void {
  const doc = get<{ file_name: string }>(db, "SELECT file_name FROM documents WHERE id = ? AND employee_id = ?", documentId, employeeId);
  if (!doc) throw new RuleError("That document entry no longer exists.");
  run(db, "DELETE FROM documents WHERE id = ?", documentId);
  audit(db, "edit", "document", documentId, `Removed document entry "${doc.file_name}"`);
}

// ── Reference lists used by forms ───────────────────────────────────────────

export type Option = { id: number; label: string };

export function referenceLists(db: Db) {
  return {
    departments: all<Option>(db, "SELECT id, name AS label FROM departments ORDER BY name COLLATE NOCASE"),
    positions: all<Option>(db, "SELECT id, title AS label FROM positions ORDER BY title COLLATE NOCASE"),
    schedules: all<Option & { is_default: number }>(
      db,
      "SELECT id, name || ' (' || time_in || ' to ' || time_out || ')' AS label, is_default FROM schedules ORDER BY is_default DESC, name COLLATE NOCASE",
    ),
  };
}
