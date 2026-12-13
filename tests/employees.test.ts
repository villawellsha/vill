import { beforeEach, describe, expect, it } from "vitest";
import { get, openDatabase, type Db } from "@/lib/db-core";
import { addPositionEntry, addSalaryEntry, createEmployee, createSchema, getEmployee, listEmployees, nextEmployeeNo, updateEmployment } from "@/lib/employees";
import { formatGovId, formatPeso, govIdWarning, parsePeso } from "@/lib/format";
import { seed } from "@/lib/seed";

const TODAY = "2026-07-15";
let db: Db;
beforeEach(() => {
  db = openDatabase(":memory:");
  seed(db, TODAY);
});

const newEmployee = (over: Record<string, string> = {}) =>
  createSchema.parse({
    employee_no: "EMP-0013", first_name: "Test", middle_name: "", last_name: "Person", birth_date: "", email: "", mobile: "", address: "",
    sss_no: "34-1234567-8", philhealth_no: "", pagibig_no: "", tin: "123", schedule_id: "1", date_hired: "2026-07-01", date_separated: "",
    employment_status: "probationary", position_id: "1", department_id: "1", base_monthly_salary: "25,000", ...over,
  });

describe("employees", () => {
  it("suggests the next employee number", () => {
    expect(nextEmployeeNo(db)).toBe("EMP-0013");
    expect(nextEmployeeNo(openDatabase(":memory:"))).toBe("EMP-0001");
  });

  it("creates an employee with first history entries and warns about odd ID lengths", () => {
    const { id, warnings } = createEmployee(db, newEmployee());
    expect(getEmployee(db, id)?.sss_no).toBe("3412345678");
    expect(getEmployee(db, id)?.base_monthly_salary).toBe(2500000);
    expect(get<{ n: number }>(db, "SELECT COUNT(*) n FROM salary_history WHERE employee_id = ?", id)?.n).toBe(1);
    expect(get<{ n: number }>(db, "SELECT COUNT(*) n FROM position_history WHERE employee_id = ?", id)?.n).toBe(1);
    expect(warnings).toEqual(["TIN number has 3 digits; expected 9 or 12."]);
    expect(() => createEmployee(db, newEmployee())).toThrow(/already in use/);
  });

  it("requires a separation date to resign, and hides resigned people by default", () => {
    const { id } = createEmployee(db, newEmployee());
    const base = { schedule_id: 1, date_hired: "2026-07-01", date_separated: null, employment_status: "resigned" as const };
    expect(() => updateEmployment(db, id, base)).toThrow(/separation date/);
    updateEmployment(db, id, { ...base, date_separated: "2026-07-10" });
    expect(listEmployees(db).some((e) => e.id === id)).toBe(false);
    expect(listEmployees(db, { status: "resigned" }).some((e) => e.id === id)).toBe(true);
    expect(listEmployees(db, { q: "peñaflor" })).toHaveLength(1);
  });

  it("applies a salary or position entry only once it is in effect", () => {
    const { id } = createEmployee(db, newEmployee());
    addSalaryEntry(db, id, { effective_date: "2026-08-01", monthly_salary: 3000000, note: null }, TODAY);
    expect(getEmployee(db, id)?.base_monthly_salary).toBe(2500000);
    addSalaryEntry(db, id, { effective_date: "2026-07-10", monthly_salary: 2700000, note: null }, TODAY);
    expect(getEmployee(db, id)?.base_monthly_salary).toBe(2700000);
    addPositionEntry(db, id, { effective_date: "2026-07-12", position_id: 2, department_id: 2, note: null }, TODAY);
    expect(getEmployee(db, id)?.position_id).toBe(2);
  });

  it("formats pesos and government numbers", () => {
    expect(formatPeso(2500000)).toBe("₱25,000.00");
    expect(parsePeso("₱25,000.5")).toBe(2500050);
    expect(parsePeso("abc")).toBeNull();
    expect(formatGovId("sss", "3412345678")).toBe("34-1234567-8");
    expect(formatGovId("tin", "123456789000")).toBe("123-456-789-000");
    expect(govIdWarning("philhealth", "123")).toMatch(/expected 12/);
    expect(govIdWarning("pagibig", "")).toBeNull();
  });
});
