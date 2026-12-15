// SPEC-07 section 8, test 14 (staff list), plus the on-leave and summary reads
// of section 6.5. The privacy tests here must FAIL if a salary, a government
// number, a birth date, an address, a mobile number or an email address ever
// appears in what the HR system sends to another app.
import { describe, expect, it } from "vitest";
import { all, run, type Db } from "@/lib/db-core";
import { seed } from "@/lib/seed";
import { displayName, STAFF_FIELDS } from "@/lib/suite-data";
import { onLeaveRoute, staffRoute, summaryRoute } from "@/lib/suite-endpoints";
import { fixture, testDb, TODAY } from "./helpers";
import { approvedLeave, NOON, signedGet, testSuite } from "./suite-helpers";

type EmployeeRow = Record<string, string | number | null>;

/** Everything about a person that must never cross to another app. */
const FORBIDDEN_COLUMNS = ["base_monthly_salary", "sss_no", "philhealth_no", "pagibig_no", "tin", "birth_date", "address", "mobile", "email", "middle_name", "last_name", "date_hired", "date_separated"];
const FORBIDDEN_KEY = /salary|pay|wage|sss|philhealth|pagibig|pag_ibig|tin|birth|address|mobile|phone|email|gov|hired|separated|reason|leave_type|^id$|employee_id/i;

function allKeys(value: unknown, into: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v) => allKeys(v, into));
  else if (value && typeof value === "object") {
    for (const [key, v] of Object.entries(value)) {
      into.push(key);
      allKeys(v, into);
    }
  }
  return into;
}

/**
 * Every forbidden detail of every employee found in a response, by value (the
 * real data in the database) and by key name. An empty list means clean.
 */
async function findLeaks(db: Db, responseText: string): Promise<string[]> {
  const leaks: string[] = [];
  const employees = await all<EmployeeRow>(db, "SELECT * FROM employees");
  expect(employees.length).toBeGreaterThan(0);
  const salaries = await all<{ monthly_salary: number }>(db, "SELECT monthly_salary FROM salary_history");
  const reasons = await all<{ reason: string; decision_note: string | null }>(db, "SELECT reason, decision_note FROM leave_requests");
  const values = new Map<string, string>();
  for (const e of employees) {
    for (const column of FORBIDDEN_COLUMNS) {
      const value = e[column];
      if (value === null || value === undefined || String(value).length < 3) continue;
      values.set(String(value), `${column} of ${e.employee_no}`);
      // Salaries are stored in centavos: look for the peso figure too, plain and with separators.
      if (column === "base_monthly_salary") {
        const pesos = Number(value) / 100;
        values.set(String(pesos), `salary in pesos of ${e.employee_no}`);
        values.set(pesos.toLocaleString("en-PH"), `salary in pesos of ${e.employee_no}`);
      }
    }
  }
  for (const s of salaries) {
    values.set(String(s.monthly_salary), "a salary history amount");
    values.set(String(s.monthly_salary / 100), "a salary history amount in pesos");
  }
  for (const r of reasons) {
    values.set(r.reason, "a leave reason");
    if (r.decision_note) values.set(r.decision_note, "a leave decision note");
  }
  const haystack = responseText.toLowerCase();
  for (const [value, what] of values) if (haystack.includes(value.toLowerCase())) leaks.push(what);
  for (const key of allKeys(JSON.parse(responseText))) if (FORBIDDEN_KEY.test(key)) leaks.push(`key "${key}"`);
  return leaks;
}

describe("14. staff list", () => {
  it("writes the display name as first name and last initial", () => {
    expect(displayName("Maria", "Santos")).toBe("Maria S.");
    expect(displayName("  Ana  ", "dela Cruz")).toBe("Ana D.");
    expect(displayName("Juan Miguel", "Garcia")).toBe("Juan Miguel G.");
    expect(displayName("Niño", "Ñiguez")).toBe("Niño Ñ.");
    expect(displayName("Cher", "")).toBe("Cher");
  });

  it("holds exactly the four allowed fields, for current employees only", async () => {
    const f = await fixture();
    await f.addEmployee({ no: "E-0007", first: "Maria", last: "Santos", salary: 3800000 });
    await f.addEmployee({ no: "E-0002", first: "Jose", last: "Reyes", status: "probationary" });
    await f.addEmployee({ no: "E-0009", first: "Benjie", last: "Castillo", separated: "2026-06-30" });
    await run(
      f.db,
      `UPDATE employees SET middle_name = 'Lopez', birth_date = '1990-02-03', email = 'maria@example.com', mobile = '09171234567', address = '12 Mabini St., Quezon City',
         sss_no = '3412345678', philhealth_no = '120987654321', pagibig_no = '121112345678', tin = '123456789000' WHERE employee_no = 'E-0007'`,
    );
    const response = await staffRoute(testSuite(f.db))(await signedGet("kpi", "/api/suite/staff"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    // The whole answer, byte for byte: nothing can hide in it.
    expect(text).toBe(
      JSON.stringify({
        staff: [
          { employee_no: "E-0002", display_name: "Jose R.", department: "Operations", position: "Associate" },
          { employee_no: "E-0007", display_name: "Maria S.", department: "Operations", position: "Associate" },
        ],
      }),
    );
    expect([...STAFF_FIELDS]).toEqual(["employee_no", "display_name", "department", "position"]);
    expect(await findLeaks(f.db, text)).toEqual([]);
  });

  it("contains no salary, government number, birth date, address, mobile or email of any seeded employee", async () => {
    const db = await testDb();
    await seed(db, TODAY);
    // Give the checks something of every kind to find, also for the resigned employee.
    expect(await all(db, "SELECT 1 AS x FROM employees WHERE base_monthly_salary IS NULL OR sss_no IS NULL OR philhealth_no IS NULL OR pagibig_no IS NULL OR tin IS NULL OR birth_date IS NULL OR address IS NULL OR mobile IS NULL OR email IS NULL")).toEqual([]);
    const response = await staffRoute(testSuite(db))(await signedGet("book", "/api/suite/staff"));
    const text = await response.text();
    const body = JSON.parse(text) as { staff: Record<string, unknown>[] };

    expect(Object.keys(body)).toEqual(["staff"]);
    expect(body.staff).toHaveLength(11);
    for (const entry of body.staff) {
      expect(Object.keys(entry)).toEqual(["employee_no", "display_name", "department", "position"]);
      for (const value of Object.values(entry)) expect(typeof value).toBe("string");
    }
    expect(body.staff[0]).toEqual({ employee_no: "EMP-0001", display_name: "Maria Clara S.", department: "Admin", position: "HR Officer" });
    // The seeded resigned employee (EMP-0012, Benjie Castillo) is absent.
    expect(body.staff.map((s) => s.employee_no)).not.toContain("EMP-0012");
    expect(text).not.toContain("Benjie");

    expect(await findLeaks(db, text)).toEqual([]);
  });

  it("the leak check itself catches each kind of detail (so a clean result means something)", async () => {
    const db = await testDb();
    await seed(db, TODAY);
    const [maria] = await all<EmployeeRow>(db, "SELECT * FROM employees WHERE employee_no = 'EMP-0001'");
    const clean = { employee_no: "EMP-0001", display_name: "Maria Clara S.", department: "Admin", position: "HR Officer" };
    const leaky = (extra: Record<string, unknown>) => JSON.stringify({ staff: [{ ...clean, ...extra }] });
    expect(await findLeaks(db, leaky({}))).toEqual([]);
    for (const column of ["base_monthly_salary", "sss_no", "philhealth_no", "pagibig_no", "tin", "birth_date", "address", "mobile", "email"]) {
      // Under its own name, and hidden under an innocent-looking one.
      expect(await findLeaks(db, leaky({ [column]: maria[column] })), column).not.toEqual([]);
      expect(await findLeaks(db, leaky({ note: `x ${maria[column]} y` })), column).not.toEqual([]);
    }
    expect(await findLeaks(db, leaky({ note: "38000" }))).not.toEqual([]); // the salary in pesos
    expect(await findLeaks(db, leaky({ note: "38,000" }))).not.toEqual([]);
    expect(await findLeaks(db, leaky({ display_name: "Maria Clara Santos" }))).not.toEqual([]); // the full last name
    expect(await findLeaks(db, leaky({ salary: 0 }))).not.toEqual([]); // a forbidden key, whatever its value
  });

  it("answers only book, stock, shop and kpi, and gives nothing without a valid signature", async () => {
    const f = await fixture();
    await f.addEmployee();
    const route = staffRoute(testSuite(f.db));
    for (const caller of ["book", "stock", "shop", "kpi"] as const) expect((await route(await signedGet(caller, "/api/suite/staff"))).status, caller).toBe(200);
    const refused = [
      await route(await signedGet("site", "/api/suite/staff")),
      await route(await signedGet("hr", "/api/suite/staff")),
      await route(new Request("https://hr.test/api/suite/staff")),
      await route(await signedGet("kpi", "/api/suite/staff", NOON, "a-different-secret-that-is-long-enough-xx")),
      await route(await signedGet("kpi", "/api/suite/staff", "2026-07-15T03:54:00.000Z")), // signed 6 minutes ago
      await route(await signedGet("kpi", "/api/suite/staff?all=1").then((r) => new Request("https://hr.test/api/suite/staff", { headers: r.headers }))),
    ];
    for (const response of refused) {
      expect(response.status).toBe(401);
      expect(await response.text()).toBe('{"error":"unauthorized"}');
    }
  });
});

describe("6.5 on leave", () => {
  it("lists display names only, for approved leave covering the date, current employees", async () => {
    const f = await fixture();
    const maria = await f.addEmployee({ first: "Maria", last: "Santos" });
    const jose = await f.addEmployee({ first: "Jose", last: "Reyes" });
    const ana = await f.addEmployee({ first: "Ana", last: "Dela Cruz" });
    const gone = await f.addEmployee({ first: "Benjie", last: "Castillo", separated: "2026-07-31" });
    await approvedLeave(f.db, maria, f.vacation, "2026-07-08", "2026-07-10");
    await approvedLeave(f.db, maria, f.sick, "2026-07-10", "2026-07-10"); // two requests, one person: listed once
    await approvedLeave(f.db, jose, f.sick, "2026-07-10", "2026-07-10", "pending");
    await approvedLeave(f.db, ana, f.unpaid, "2026-07-10", "2026-07-13");
    await approvedLeave(f.db, gone, f.vacation, "2026-07-10", "2026-07-10");
    const route = onLeaveRoute(testSuite(f.db));
    const ask = async (date: string) => {
      const response = await route(await signedGet("book", `/api/suite/on-leave?date=${date}`));
      return { status: response.status, text: await response.text() };
    };

    expect((await ask("2026-07-10")).text).toBe(JSON.stringify({ date: "2026-07-10", on_leave: [{ display_name: "Ana D." }, { display_name: "Maria S." }] }));
    expect((await ask("2026-07-08")).text).toBe(JSON.stringify({ date: "2026-07-08", on_leave: [{ display_name: "Maria S." }] }));
    expect((await ask("2026-07-13")).text).toBe(JSON.stringify({ date: "2026-07-13", on_leave: [{ display_name: "Ana D." }] }));
    expect((await ask("2026-07-14")).text).toBe(JSON.stringify({ date: "2026-07-14", on_leave: [] }));
    // Not the kind of leave, not the reason, not the dates, nothing else about the person.
    expect(await findLeaks(f.db, (await ask("2026-07-10")).text)).toEqual([]);

    for (const bad of ["", "2026-7-10", "2026-02-30", "tomorrow", "2026-07-10x", "2026-07-10 OR 1=1"]) {
      const response = await route(await signedGet("book", `/api/suite/on-leave?date=${encodeURIComponent(bad)}`));
      expect(response.status, bad).toBe(400);
      expect(await response.json()).toEqual({ error: "bad_request" });
    }
    expect((await route(await signedGet("book", "/api/suite/on-leave"))).status).toBe(400);
  });

  it("answers only book, and nothing leaks from the seeded data", async () => {
    const db = await testDb();
    await seed(db, TODAY);
    const route = onLeaveRoute(testSuite(db));
    const path = `/api/suite/on-leave?date=${TODAY}`;
    const text = await (await route(await signedGet("book", path))).text();
    // The seed has exactly one approved leave covering today: Ana Dela Cruz.
    expect(text).toBe(JSON.stringify({ date: TODAY, on_leave: [{ display_name: "Ana D." }] }));
    expect(await findLeaks(db, text)).toEqual([]);
    for (const caller of ["kpi", "stock", "shop", "site"] as const) expect((await route(await signedGet(caller, path))).status, caller).toBe(401);
    expect((await route(new Request(`https://hr.test${path}`))).status).toBe(401);
  });
});

describe("summary line for the launcher", () => {
  it("counts leave requests waiting for a decision", async () => {
    const f = await fixture();
    const a = await f.addEmployee();
    const gone = await f.addEmployee({ separated: "2026-07-01" });
    const route = summaryRoute(testSuite(f.db));
    const line = async () => (await route(await signedGet("kpi", "/api/suite/summary"))).text();
    expect(await line()).toBe('{"line":""}');
    await approvedLeave(f.db, a, f.vacation, "2026-07-20", "2026-07-20", "pending");
    await approvedLeave(f.db, a, f.vacation, "2026-07-21", "2026-07-21", "approved");
    await approvedLeave(f.db, a, f.vacation, "2026-07-22", "2026-07-22", "denied");
    await approvedLeave(f.db, gone, f.vacation, "2026-06-22", "2026-06-22", "pending"); // resigned: not on the dashboard either
    expect(await line()).toBe('{"line":"1 leave request waiting"}');
    await approvedLeave(f.db, a, f.sick, "2026-07-23", "2026-07-23", "pending");
    expect(await line()).toBe('{"line":"2 leave requests waiting"}');
    expect((await route(await signedGet("book", "/api/suite/summary"))).status).toBe(401);
    expect((await route(new Request("https://hr.test/api/suite/summary"))).status).toBe(401);
  });

  it("says 2 leave requests waiting for the seeded data", async () => {
    const db = await testDb();
    await seed(db, TODAY);
    expect(await (await summaryRoute(testSuite(db))(await signedGet("kpi", "/api/suite/summary"))).json()).toEqual({ line: "2 leave requests waiting" });
  });
});
