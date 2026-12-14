import { z } from "zod";
import { all, audit, get, insert, run, RuleError, transaction, type Db } from "./db-core";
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
  name: "lower(e.last_name), lower(e.first_name)",
  position: "lower(p.title)",
  department: "lower(d.name)",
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

export function listEmployees(db: Db, filter: EmployeeFilter = {}): Promise<Employee[]> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  const status = filter.status ?? "active";
  if (status === "active") where.push("e.employment_status <> 'resigned'");
  else if (status !== "all") {
    params.push(status);
    where.push(`e.employment_status = $${params.length}`);
  }
  if (filter.departmentId) {
    params.push(filter.departmentId);
    where.push(`e.department_id = $${params.length}`);
  }
  if (filter.q?.trim()) {
    // ILIKE on "C"-collated columns ignores case for ASCII letters only, as before.
    params.push(`%${filter.q.trim().replace(/[%_\\]/g, "")}%`);
    const like = `$${params.length}`;
    where.push(`(e.first_name || ' ' || e.last_name ILIKE ${like} OR e.last_name || ', ' || e.first_name ILIKE ${like} OR e.employee_no ILIKE ${like})`);
  }
  const dir = filter.dir === "desc" ? "DESC" : "ASC";
  const order = SORTS[filter.sort ?? "name"].split(", ").map((c) => `${c} ${dir}`).join(", ");
  return all<Employee>(db, `${SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${order}, e.id`, ...params);
}

export function getEmployee(db: Db, id: number): Promise<Employee | undefined> {
  return get<Employee>(db, `${SELECT} WHERE e.id = $1`, id);
}

/** Suggests the number after the highest one in use, keeping its prefix and width. */
export async function nextEmployeeNo(db: Db): Promise<string> {
  const rows = await all<{ employee_no: string }>(db, "SELECT employee_no FROM employees");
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

async function checkUniqueNo(db: Db, employeeNo: string, exceptId = 0) {
  const taken = await get<{ id: number }>(db, "SELECT id FROM employees WHERE employee_no = $1 AND id <> $2", employeeNo, exceptId);
  if (taken) throw new RuleError(`Employee number ${employeeNo} is already in use.`);
}

async function mustExist(db: Db, table: "positions" | "departments" | "schedules", id: number, label: string) {
  if (!(await get(db, `SELECT id FROM ${table} WHERE id = $1`, id))) throw new RuleError(`That ${label} no longer exists.`);
}

export async function createEmployee(db: Db, raw: CreateInput): Promise<{ id: number; warnings: string[] }> {
  const input = { ...raw, ...checkEmployment(raw) };
  return transaction(db, async (db) => {
    await checkUniqueNo(db, input.employee_no);
    await mustExist(db, "positions", input.position_id, "position");
    await mustExist(db, "departments", input.department_id, "department");
    await mustExist(db, "schedules", input.schedule_id, "schedule");
    const now = new Date().toISOString();
    const id = await insert(
      db,
      `INSERT INTO employees (employee_no, first_name, middle_name, last_name, birth_date, email, mobile, address,
         position_id, department_id, schedule_id, date_hired, date_separated, employment_status, base_monthly_salary,
         sss_no, philhealth_no, pagibig_no, tin, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21) RETURNING id`,
      input.employee_no, input.first_name, input.middle_name, input.last_name, input.birth_date, input.email, input.mobile, input.address,
      input.position_id, input.department_id, input.schedule_id, input.date_hired, input.date_separated, input.employment_status,
      input.base_monthly_salary, input.sss_no, input.philhealth_no, input.pagibig_no, input.tin, now, now,
    );
    await run(db, "INSERT INTO salary_history (employee_id, effective_date, monthly_salary, note) VALUES ($1, $2, $3, 'Starting salary')", id, input.date_hired, input.base_monthly_salary);
    await run(db, "INSERT INTO position_history (employee_id, effective_date, position_id, department_id, note) VALUES ($1, $2, $3, $4, 'Hired')", id, input.date_hired, input.position_id, input.department_id);
    await audit(db, "create", "employee", id, `Added employee ${input.employee_no} ${input.first_name} ${input.last_name}`);
    return { id, warnings: govWarnings(input) };
  });
}

export function updateDetails(db: Db, id: number, input: DetailsInput): Promise<{ warnings: string[] }> {
  return transaction(db, async (db) => {
    if (!(await getEmployee(db, id))) throw new RuleError("That employee no longer exists.");
    await checkUniqueNo(db, input.employee_no, id);
    await run(
      db,
      `UPDATE employees SET employee_no = $1, first_name = $2, middle_name = $3, last_name = $4, birth_date = $5, email = $6, mobile = $7,
         address = $8, sss_no = $9, philhealth_no = $10, pagibig_no = $11, tin = $12, updated_at = $13 WHERE id = $14`,
      input.employee_no, input.first_name, input.middle_name, input.last_name, input.birth_date, input.email, input.mobile,
      input.address, input.sss_no, input.philhealth_no, input.pagibig_no, input.tin, new Date().toISOString(), id,
    );
    await audit(db, "edit", "employee", id, `Edited details of ${input.employee_no}`);
    return { warnings: govWarnings(input) };
  });
}

export async function updateEmployment(db: Db, id: number, raw: EmploymentInput): Promise<void> {
  const input = checkEmployment(raw);
  await transaction(db, async (db) => {
    const employee = await getEmployee(db, id);
    if (!employee) throw new RuleError("That employee no longer exists.");
    await mustExist(db, "schedules", input.schedule_id, "schedule");
    await run(
      db,
      "UPDATE employees SET schedule_id = $1, date_hired = $2, date_separated = $3, employment_status = $4, updated_at = $5 WHERE id = $6",
      input.schedule_id, input.date_hired, input.date_separated, input.employment_status, new Date().toISOString(), id,
    );
    const what = input.employment_status === "resigned" ? `marked resigned effective ${input.date_separated}` : `status ${input.employment_status}`;
    await audit(db, "edit", "employee", id, `Edited employment of ${employee.employee_no}: ${what}`);
  });
}

// ── Salary and position history ─────────────────────────────────────────────

export type SalaryEntry = { id: number; effective_date: string; monthly_salary: number; note: string };
export type PositionEntry = { id: number; effective_date: string; position_title: string; department_name: string; note: string };

export function salaryHistory(db: Db, employeeId: number): Promise<SalaryEntry[]> {
  return all<SalaryEntry>(db, "SELECT id, effective_date, monthly_salary, note FROM salary_history WHERE employee_id = $1 ORDER BY effective_date DESC, id DESC", employeeId);
}

export function positionHistory(db: Db, employeeId: number): Promise<PositionEntry[]> {
  return all<PositionEntry>(
    db,
    `SELECT h.id, h.effective_date, p.title AS position_title, d.name AS department_name, h.note
     FROM position_history h JOIN positions p ON p.id = h.position_id JOIN departments d ON d.id = h.department_id
     WHERE h.employee_id = $1 ORDER BY h.effective_date DESC, h.id DESC`,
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
export async function salaryOn(db: Db, employeeId: number, date: string): Promise<number | null> {
  return (
    (await get<{ monthly_salary: number }>(
      db,
      "SELECT monthly_salary FROM salary_history WHERE employee_id = $1 AND effective_date <= $2 ORDER BY effective_date DESC, id DESC LIMIT 1",
      employeeId,
      date,
    ))?.monthly_salary ?? null
  );
}

export async function addSalaryEntry(db: Db, employeeId: number, input: z.infer<typeof salaryEntrySchema>, today = manilaToday()): Promise<void> {
  await transaction(db, async (db) => {
    const employee = await getEmployee(db, employeeId);
    if (!employee) throw new RuleError("That employee no longer exists.");
    await run(db, "INSERT INTO salary_history (employee_id, effective_date, monthly_salary, note) VALUES ($1, $2, $3, $4)", employeeId, input.effective_date, input.monthly_salary, input.note ?? "");
    // The employee's current salary follows the latest entry effective today or earlier.
    const current = await salaryOn(db, employeeId, today);
    if (current !== null) await run(db, "UPDATE employees SET base_monthly_salary = $1, updated_at = $2 WHERE id = $3", current, new Date().toISOString(), employeeId);
    // The amount is deliberately left out of the audit summary.
    await audit(db, "create", "salary_history", employeeId, `Added a salary entry for ${employee.employee_no} effective ${input.effective_date}`);
  });
}

export async function addPositionEntry(db: Db, employeeId: number, input: z.infer<typeof positionEntrySchema>, today = manilaToday()): Promise<void> {
  await transaction(db, async (db) => {
    const employee = await getEmployee(db, employeeId);
    if (!employee) throw new RuleError("That employee no longer exists.");
    await mustExist(db, "positions", input.position_id, "position");
    await mustExist(db, "departments", input.department_id, "department");
    await run(db, "INSERT INTO position_history (employee_id, effective_date, position_id, department_id, note) VALUES ($1, $2, $3, $4, $5)", employeeId, input.effective_date, input.position_id, input.department_id, input.note ?? "");
    const current = await get<{ position_id: number; department_id: number }>(
      db,
      "SELECT position_id, department_id FROM position_history WHERE employee_id = $1 AND effective_date <= $2 ORDER BY effective_date DESC, id DESC LIMIT 1",
      employeeId,
      today,
    );
    if (current) await run(db, "UPDATE employees SET position_id = $1, department_id = $2, updated_at = $3 WHERE id = $4", current.position_id, current.department_id, new Date().toISOString(), employeeId);
    await audit(db, "create", "position_history", employeeId, `Added a position entry for ${employee.employee_no} effective ${input.effective_date}`);
  });
}

// ── Documents (names only) ──────────────────────────────────────────────────

export type DocumentRow = { id: number; file_name: string; note: string | null; added_at: string };

export const documentSchema = z.object({ file_name: requiredText("File name", 200), note: optionalText("Note", 300) });

export function listDocuments(db: Db, employeeId: number): Promise<DocumentRow[]> {
  return all<DocumentRow>(db, "SELECT id, file_name, note, added_at FROM documents WHERE employee_id = $1 ORDER BY added_at DESC, id DESC", employeeId);
}

export async function addDocument(db: Db, employeeId: number, input: z.infer<typeof documentSchema>): Promise<void> {
  await transaction(db, async (db) => {
    if (!(await getEmployee(db, employeeId))) throw new RuleError("That employee no longer exists.");
    const id = await insert(db, "INSERT INTO documents (employee_id, file_name, note, added_at) VALUES ($1, $2, $3, $4) RETURNING id", employeeId, input.file_name, input.note, new Date().toISOString());
    await audit(db, "create", "document", id, `Listed document "${input.file_name}"`);
  });
}

export async function removeDocument(db: Db, employeeId: number, documentId: number): Promise<void> {
  await transaction(db, async (db) => {
    const doc = await get<{ file_name: string }>(db, "SELECT file_name FROM documents WHERE id = $1 AND employee_id = $2", documentId, employeeId);
    if (!doc) throw new RuleError("That document entry no longer exists.");
    await run(db, "DELETE FROM documents WHERE id = $1", documentId);
    await audit(db, "edit", "document", documentId, `Removed document entry "${doc.file_name}"`);
  });
}

// ── Reference lists used by forms ───────────────────────────────────────────

export type Option = { id: number; label: string };

export async function referenceLists(db: Db) {
  return {
    departments: await all<Option>(db, "SELECT id, name AS label FROM departments ORDER BY lower(name), id"),
    positions: await all<Option>(db, "SELECT id, title AS label FROM positions ORDER BY lower(title), id"),
    schedules: await all<Option & { is_default: number }>(
      db,
      "SELECT id, name || ' (' || time_in || ' to ' || time_out || ')' AS label, is_default FROM schedules ORDER BY is_default DESC, lower(name), id",
    ),
  };
}
