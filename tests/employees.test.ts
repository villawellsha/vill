import { beforeEach, describe, expect, it } from "vitest";
import { get, type Db } from "@/lib/db-core";
import { addPositionEntry, addSalaryEntry, createEmployee, createSchema, getEmployee, listEmployees, nextEmployeeNo, updateEmployment } from "@/lib/employees";
import { formatGovId, formatPeso, govIdWarning, parsePeso } from "@/lib/format";
import { seed } from "@/lib/seed";
import { testDb } from "./helpers";

const TODAY = "2026-07-15";
let db: Db;
beforeEach(async () => {
  db = await testDb();
  await seed(db, TODAY);
});

const newEmployee = (over: Record<string, string> = {}) =>
  createSchema.parse({
    employee_no: "EMP-0013", first_name: "Test", middle_name: "", last_name: "Person", birth_date: "", email: "", mobile: "", address: "",
    sss_no: "34-1234567-8", philhealth_no: "", pagibig_no: "", tin: "123", schedule_id: "1", date_hired: "2026-07-01", date_separated: "",
    employment_status: "probationary", position_id: "1", department_id: "1", base_monthly_salary: "25,000", ...over,
  });

describe("employees", () => {
  it("suggests the next employee number", async () => {
    expect(await nextEmployeeNo(db)).toBe("EMP-0013");
    expect(await nextEmployeeNo((await testDb()))).toBe("EMP-0001");
  });

  it("creates an employee with first history entries and warns about odd ID lengths", async () => {
    const { id, warnings } = await createEmployee(db, newEmployee());
    expect((await getEmployee(db, id))?.sss_no).toBe("3412345678");
    expect((await getEmployee(db, id))?.base_monthly_salary).toBe(2500000);
    expect((await get<{ n: number }>(db, "SELECT COUNT(*)::int n FROM salary_history WHERE employee_id = $1", id))?.n).toBe(1);
    expect((await get<{ n: number }>(db, "SELECT COUNT(*)::int n FROM position_history WHERE employee_id = $1", id))?.n).toBe(1);
    expect(warnings).toEqual(["TIN number has 3 digits; expected 9 or 12."]);
    await expect(createEmployee(db, newEmployee())).rejects.toThrow(/already in use/);
  });

  it("requires a separation date to resign, and hides resigned people by default", async () => {
    const { id } = await createEmployee(db, newEmployee());
    const base = { schedule_id: 1, date_hired: "2026-07-01", date_separated: null, employment_status: "resigned" as const };
    await expect(updateEmployment(db, id, base)).rejects.toThrow(/separation date/);
    await updateEmployment(db, id, { ...base, date_separated: "2026-07-10" });
    expect((await listEmployees(db)).some((e) => e.id === id)).toBe(false);
    expect((await listEmployees(db, { status: "resigned" })).some((e) => e.id === id)).toBe(true);
    expect(await listEmployees(db, { q: "peñaflor" })).toHaveLength(1);
  });

  it("applies a salary or position entry only once it is in effect", async () => {
    const { id } = await createEmployee(db, newEmployee());
    await addSalaryEntry(db, id, { effective_date: "2026-08-01", monthly_salary: 3000000, note: null }, TODAY);
    expect((await getEmployee(db, id))?.base_monthly_salary).toBe(2500000);
    await addSalaryEntry(db, id, { effective_date: "2026-07-10", monthly_salary: 2700000, note: null }, TODAY);
    expect((await getEmployee(db, id))?.base_monthly_salary).toBe(2700000);
    await addPositionEntry(db, id, { effective_date: "2026-07-12", position_id: 2, department_id: 2, note: null }, TODAY);
    expect((await getEmployee(db, id))?.position_id).toBe(2);
  });

  it("formats pesos and government numbers", async () => {
    expect(formatPeso(2500000)).toBe("₱25,000.00");
    expect(parsePeso("₱25,000.5")).toBe(2500050);
    expect(parsePeso("abc")).toBeNull();
    expect(formatGovId("sss", "3412345678")).toBe("34-1234567-8");
    expect(formatGovId("tin", "123456789000")).toBe("123-456-789-000");
    expect(govIdWarning("philhealth", "123")).toMatch(/expected 12/);
    expect(govIdWarning("pagibig", "")).toBeNull();
  });
});
