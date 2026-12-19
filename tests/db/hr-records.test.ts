import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Actor, type TestDb } from "../helpers/db";
import { createHrCast, hrKit, type HrCast } from "../helpers/hr";
import { makeProperty } from "../helpers/inventory";

/**
 * Build step 18: HR records (rules 53 to 56, 69) and the row policies of
 * employees, employee_private, compensation and employee_documents.
 * Every name, number and amount here is made up for the test.
 */

let db: TestDb;
let cast: HrCast;
let kit: ReturnType<typeof hrKit>;
let boss: string;
let worker: string;
let other: string;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createHrCast(db, await createCast(db));
  kit = hrKit(db, cast);
  ({ boss, worker, other } = await kit.team());
});
afterAll(() => db.close());

const call = <T = Record<string, unknown>>(actor: Actor, text: string, params: unknown[] = []) => kit.call<T>(actor, text, params);
const one = <T = Record<string, unknown>>(text: string, params: unknown[] = []) => kit.one<T>(text, params);
const auditCount = async (action: string, recordId: string) =>
  (await one<{ n: number }>("select count(*)::int as n from rentals.audit_log where action = $1 and record_id = $2", [action, recordId])).n;
/** Everyone who must never see HR data that is not theirs. */
const outsiders = (): Actor[] => [cast.tenant, cast.caretaker, cast.staff, cast.colleague];

describe("rule 53: an employee record exists on its own", () => {
  it("HR makes a record with no login, and a login exists with no record", async () => {
    const id = await kit.employee({ name: "No Login Yet" });
    expect(await one("select profile_id, status from rentals.employees where id = $1", [id])).toEqual({ profile_id: null, status: "active" });
    expect(await call(cast.tenant, "select rentals.my_employee_id() as id")).toEqual([{ id: null }]);
    expect(await call(cast.tenant, "select rentals.my_employee_record() as record")).toEqual([{ record: null }]);
  });

  it("only hr and the admin add or change a record; payroll, a supervisor, office staff and everyone else are refused", async () => {
    for (const actor of [cast.payroll, cast.supervisor, cast.staff, cast.caretaker, cast.employee, cast.tenant]) {
      await expect(call(actor, "select rentals.save_employee(null, '', 'Someone New', '', null, null, null, null, 'active')")).rejects.toThrow(/Only HR changes employee records/);
      await expect(call(actor, "select rentals.save_employee($1, '', 'Renamed', '', null, null, null, null, 'active')", [worker])).rejects.toThrow(/Only HR changes employee records/);
    }
    await expect(call("anon", "select rentals.save_employee(null, '', 'Someone New', '', null, null, null, null, 'active')")).rejects.toThrow(/permission denied/);
    const [{ id }] = await call<{ id: string }>(cast.admin, "select rentals.save_employee(null, 'A-1', 'Made By Admin', 'Clerk', null, null, null, null, 'active') as id");
    await call(cast.hr, "select rentals.save_employee($1, 'A-1', 'Made By Admin', 'Senior clerk', null, null, null, null, 'inactive')", [id]);
    expect(await one("select position, status from rentals.employees where id = $1", [id])).toEqual({ position: "Senior clerk", status: "inactive" });
  });

  it("checks what is typed: a name, a unique employee number, sensible dates, and no circle of supervisors", async () => {
    await expect(call(cast.hr, "select rentals.save_employee(null, '', 'X', '', null, null, null, null, 'active')")).rejects.toThrow(/full name/);
    await expect(call(cast.hr, "select rentals.save_employee(null, 't-1', 'Same Number', '', null, null, null, null, 'active')")).rejects.toThrow(/already has that employee number/);
    await expect(call(cast.hr, "select rentals.save_employee(null, '', 'Bad Dates', '', null, null, date '2026-03-01', date '2026-02-01', 'active')")).rejects.toThrow(/cannot be before/);
    await expect(call(cast.hr, "select rentals.save_employee($1, 'T-1', 'Test Supervisor', '', null, $1, null, null, 'active')", [boss])).rejects.toThrow(/report to themselves/);
    await expect(call(cast.hr, "select rentals.save_employee($1, 'T-1', 'Test Supervisor', '', null, $2, null, null, 'active')", [boss, worker])).rejects.toThrow(/report to each other/);
    await expect(call(cast.hr, "select rentals.save_employee($1, '', 'Nobody', '', null, null, null, null, 'active')", [randomUUID()])).rejects.toThrow(/not found/);
  });

  it("nobody writes the table directly, and a record is never deleted", async () => {
    for (const actor of [cast.admin, cast.hr, cast.payroll, cast.staff, cast.employee]) {
      await expect(call(actor, "insert into rentals.employees (full_name) values ('Direct')")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.employees set full_name = 'Changed' where id = $1", [worker])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.employees where id = $1", [worker])).rejects.toThrow(/permission denied/);
    }
  });
});

describe("rule 54: linking a login", () => {
  it("changes that login's role from tenant to employee, writes the audit log, and is refused twice", async () => {
    const login = await db.createUser("new.hire@example.test");
    const record = await kit.employee({ name: "New Hire" });
    expect((await one<{ role: string }>("select role from rentals.profiles where id = $1", [login])).role).toBe("tenant");
    await call(cast.hr, "select rentals.link_employee_login($1, ' New.Hire@Example.test ')", [record]);
    expect(await one("select role, hr_role from rentals.profiles where id = $1", [login])).toEqual({ role: "employee", hr_role: "none" });
    expect((await one<{ profile_id: string }>("select profile_id from rentals.employees where id = $1", [record])).profile_id).toBe(login);
    expect(await auditCount("employee.login_linked", record)).toBe(1);
    expect(await auditCount("profile.role_changed", login)).toBe(1);
    expect(await call({ id: login }, "select rentals.my_employee_id() as id")).toEqual([{ id: record }]);
    expect(await call(cast.hr, "select rentals.employee_login_email($1) as email", [record])).toEqual([{ email: "new.hire@example.test" }]);

    await expect(call(cast.hr, "select rentals.link_employee_login($1, 'new.hire@example.test')", [record])).rejects.toThrow(/already has a login/);
    const second = await kit.employee({ name: "Second Record" });
    await expect(call(cast.hr, "select rentals.link_employee_login($1, 'new.hire@example.test')", [second])).rejects.toThrow(/already linked to another employee/);
    await expect(call(cast.hr, "select rentals.link_employee_login($1, 'nobody@example.test')", [second])).rejects.toThrow(/No login was found/);

    await call(cast.hr, "select rentals.unlink_employee_login($1)", [record]);
    expect((await one<{ role: string }>("select role from rentals.profiles where id = $1", [login])).role).toBe("tenant");
    expect(await call({ id: login }, "select rentals.my_employee_id() as id")).toEqual([{ id: null }]);
  });

  it("leaves any other role as it is: a staff login stays staff, linked or unlinked", async () => {
    const record = await kit.employee({ name: "Office Person" });
    await call(cast.admin, "select rentals.link_employee_login($1, 'staff@example.test')", [record]);
    expect((await one<{ role: string }>("select role from rentals.profiles where id = $1", [cast.staff.id])).role).toBe("staff");
    await call(cast.admin, "select rentals.unlink_employee_login($1)", [record]);
    expect((await one<{ role: string }>("select role from rentals.profiles where id = $1", [cast.staff.id])).role).toBe("staff");
  });

  it("only hr and the admin link, unlink, or read the linked email", async () => {
    const record = await kit.employee({ name: "Not Linked" });
    for (const actor of [cast.payroll, cast.supervisor, cast.staff, cast.caretaker, cast.employee, cast.tenant]) {
      await expect(call(actor, "select rentals.link_employee_login($1, 'tenant@example.test')", [record])).rejects.toThrow(/Only HR links/);
      await expect(call(actor, "select rentals.unlink_employee_login($1)", [worker])).rejects.toThrow(/Only HR removes/);
      expect(await call(actor, "select rentals.employee_login_email($1) as email", [worker])).toEqual([{ email: null }]);
    }
    await expect(call("anon", "select rentals.link_employee_login($1, 'tenant@example.test')", [record])).rejects.toThrow(/permission denied/);
  });

  it("setting an employee's property does not change caretaker access: property_staff is untouched", async () => {
    const property = await makeProperty(db, "Test Property A");
    const record = await kit.employee({ name: "Site Person", login: cast.caretaker, property });
    expect((await one<{ property_id: string }>("select property_id from rentals.employees where id = $1", [record])).property_id).toBe(property);
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.property_staff")).n).toBe(0);
    expect(await call(cast.caretaker, "select rentals.is_assigned_to($1) as assigned", [property])).toEqual([{ assigned: false }]);
    expect(await call(cast.caretaker, "select 1 from rentals.properties where id = $1", [property])).toHaveLength(0);
    // The name of the property reaches the HR screens through a function, for HR roles only.
    expect(await call(cast.hr, "select name from rentals.hr_properties()")).toEqual([{ name: "Test Property A" }]);
    for (const actor of [cast.tenant, cast.caretaker, cast.employee]) expect(await call(actor, "select name from rentals.hr_properties()")).toEqual([]);
  });
});

describe("RLS: employees, per role", () => {
  const visible = async (actor: Actor) => (await call<{ id: string }>(actor, "select id from rentals.employees")).map((row) => row.id);

  it("hr, payroll and the admin read every record", async () => {
    for (const actor of [cast.hr, cast.payroll, cast.admin]) {
      const ids = await visible(actor);
      expect(ids).toEqual(expect.arrayContaining([boss, worker, other]));
    }
  });

  it("an employee reads their own record only, never a colleague's", async () => {
    expect(await visible(cast.employee)).toEqual([worker]);
    expect(await visible(cast.colleague)).toEqual([other]);
    expect(await call(cast.employee, "select 1 from rentals.employees where id = $1", [other])).toHaveLength(0);
    const [{ record }] = await call<{ record: Record<string, unknown> }>(cast.employee, "select rentals.my_employee_record() as record");
    expect(record).toMatchObject({ id: worker, full_name: "Test Worker", supervisor: "Test Supervisor", property: null });
  });

  it("a supervisor reads their own record and the people who report to them; without the hr_role, only their own", async () => {
    expect((await visible(cast.supervisor)).sort()).toEqual([boss, worker].sort());
    await db.sql.query("update rentals.profiles set hr_role = 'none' where id = $1", [cast.supervisor.id]);
    expect(await visible(cast.supervisor)).toEqual([boss]);
    await db.sql.query("update rentals.profiles set hr_role = 'supervisor' where id = $1", [cast.supervisor.id]);
    expect(await call(cast.supervisor, "select rentals.supervises($1) as yes, rentals.supervises($2) as no", [worker, other])).toEqual([{ yes: true, no: false }]);
  });

  it("can_see_employee answers yes or no, never null, so a check written as `not can_see` cannot be slipped past", async () => {
    for (const actor of [cast.hr, cast.payroll, cast.admin, cast.supervisor, cast.employee]) expect(await call(actor, "select rentals.can_see_employee($1) as sees", [worker])).toEqual([{ sees: true }]);
    for (const actor of [cast.colleague, cast.staff, cast.tenant]) expect(await call(actor, "select rentals.can_see_employee($1) as sees", [worker])).toEqual([{ sees: false }]);
    expect(await call(cast.tenant, "select rentals.can_see_employee(null) as sees")).toEqual([{ sees: false }]);
    expect(await call(cast.tenant, "select rentals.supervises($1) as a, rentals.is_hr_office() as b, rentals.has_any_hr_role() as c", [worker])).toEqual([{ a: false, b: false, c: false }]);
  });

  it("office staff, a caretaker with no record and a tenant read nothing; a visitor is refused", async () => {
    for (const actor of [cast.staff, cast.tenant]) expect(await visible(actor)).toEqual([]);
    await expect(call("anon", "select id from rentals.employees")).rejects.toThrow(/permission denied/);
    await expect(call("anon", "select rentals.my_employee_record()")).rejects.toThrow(/permission denied/);
  });
});

describe("rule 55 and rule 69: employee_private", () => {
  const details = { birth_date: "1990-02-03", home_address: "1 Test Street", sss_no: "00-0000000-0", tin: "000-000-000", bank_account_no: "0000000000" };

  it("hr saves private details; the audit row names the fields that changed and holds none of the values", async () => {
    expect(await call(cast.hr, "select rentals.save_employee_private($1, $2) as changed", [worker, JSON.stringify(details)])).toEqual([{ changed: 5 }]);
    // Saving the same again changes nothing and writes nothing.
    expect(await call(cast.hr, "select rentals.save_employee_private($1, $2) as changed", [worker, JSON.stringify(details)])).toEqual([{ changed: 0 }]);
    expect(await auditCount("employee_private.changed", worker)).toBe(1);
    const audit = await one<{ before: unknown; after: { fields: string[] }; actor_id: string }>("select before, after, actor_id from rentals.audit_log where action = 'employee_private.changed' and record_id = $1", [worker]);
    expect(audit.actor_id).toBe(cast.hr.id);
    expect(audit.before).toBeNull();
    expect(audit.after.fields.sort()).toEqual(Object.keys(details).sort());
    const everything = JSON.stringify(await db.sql.query("select * from rentals.audit_log"));
    for (const value of Object.values(details)) expect(everything).not.toContain(value);
  });

  it("hr, payroll and the admin read one person's details through the function, and every read is one audit row", async () => {
    const before = await auditCount("employee_private.read", worker);
    for (const actor of [cast.hr, cast.payroll, cast.admin]) {
      const [{ row }] = await call<{ row: Record<string, unknown> }>(actor, "select rentals.read_employee_private($1) as row", [worker]);
      expect(row).toMatchObject({ ...details, philhealth_no: "", bank_name: "" });
    }
    expect(await auditCount("employee_private.read", worker)).toBe(before + 3);
    const rows = await db.sql.query<{ actor_id: string; before: unknown; after: unknown }>("select actor_id, before, after from rentals.audit_log where action = 'employee_private.read' and record_id = $1 order by created_at", [worker]);
    expect(rows.map((row) => row.actor_id)).toEqual([cast.hr.id, cast.payroll.id, cast.admin.id]);
    for (const row of rows) expect([row.before, row.after]).toEqual([null, null]);
    // A person with nothing saved yet reads as empty, and that read is logged too.
    const [{ row }] = await call<{ row: Record<string, unknown> }>(cast.hr, "select rentals.read_employee_private($1) as row", [other]);
    expect(row).toMatchObject({ birth_date: null, sss_no: "" });
    expect(await auditCount("employee_private.read", other)).toBe(1);
  });

  it("everyone else is refused by the function: the employee themself, their supervisor, a colleague, office staff, a caretaker, a tenant, a visitor", async () => {
    for (const actor of [cast.employee, cast.supervisor, ...outsiders()]) {
      await expect(call(actor, "select rentals.read_employee_private($1)", [worker])).rejects.toThrow(/Private details are for HR and payroll only/);
      await expect(call(actor, "select rentals.save_employee_private($1, '{\"tin\": \"1\"}')", [worker])).rejects.toThrow(/Only HR changes private details/);
    }
    await expect(call("anon", "select rentals.read_employee_private($1)", [worker])).rejects.toThrow(/permission denied/);
    // Payroll reads but does not change.
    await expect(call(cast.payroll, "select rentals.save_employee_private($1, '{\"tin\": \"1\"}')", [worker])).rejects.toThrow(/Only HR changes private details/);
  });

  it("RLS: nobody reads or writes the table itself, whatever their role", async () => {
    for (const actor of [cast.admin, cast.hr, cast.payroll, cast.supervisor, cast.employee, ...outsiders()]) {
      await expect(call(actor, "select 1 from rentals.employee_private")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "select tin from rentals.employee_private where employee_id = $1", [worker])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "insert into rentals.employee_private (employee_id) values ($1)", [other])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.employee_private set tin = '1'")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.employee_private")).rejects.toThrow(/permission denied/);
    }
    await expect(call("anon", "select 1 from rentals.employee_private")).rejects.toThrow(/permission denied/);
  });

  it("refuses a field it does not keep, a value that is too long, and a birth date in the future", async () => {
    await expect(call(cast.hr, "select rentals.save_employee_private($1, '{\"salary\": \"1\"}')", [worker])).rejects.toThrow(/not a private detail/);
    await expect(call(cast.hr, "select rentals.save_employee_private($1, $2)", [worker, JSON.stringify({ tin: "9".repeat(41) })])).rejects.toThrow(/too long/);
    await expect(call(cast.hr, "select rentals.save_employee_private($1, '{\"birth_date\": \"2999-01-01\"}')", [worker])).rejects.toThrow(/in the past/);
    await expect(call(cast.hr, "select rentals.save_employee_private($1, '{\"birth_date\": \"not a date\"}')", [worker])).rejects.toThrow(/as a date/);
    // The message of a refusal never repeats what was typed.
    await expect(call(cast.hr, "select rentals.save_employee_private($1, $2)", [worker, JSON.stringify({ tin: "9".repeat(41) })])).rejects.not.toThrow(/9999/);
  });
});

describe("rule 56 and rule 69: compensation", () => {
  let first: string;

  it("payroll adds a pay row; a raise is a second row; the audit rows say for whom and from when, never how much", async () => {
    [{ id: first }] = await call<{ id: string }>(cast.payroll, "select rentals.add_compensation($1, date '2026-01-05', 'monthly', 2500000, 'Starting pay') as id", [worker]);
    const [{ id: raise }] = await call<{ id: string }>(cast.admin, "select rentals.add_compensation($1, date '2026-07-01', 'monthly', 2750000, 'Raise') as id", [worker]);
    expect(await db.sql.query("select effective_date::text, pay_type, rate_centavos::int as rate from rentals.compensation where employee_id = $1 order by effective_date", [worker])).toEqual([
      { effective_date: "2026-01-05", pay_type: "monthly", rate: 2500000 },
      { effective_date: "2026-07-01", pay_type: "monthly", rate: 2750000 },
    ]);
    const audit = await one<{ after: Record<string, unknown>; before: unknown }>("select before, after from rentals.audit_log where action = 'compensation.added' and record_id = $1", [raise]);
    expect(audit).toEqual({ before: null, after: { employee_id: worker, effective_date: "2026-07-01" } });
    const log = JSON.stringify(await db.sql.query("select * from rentals.audit_log where action like 'compensation.%'"));
    expect(log).not.toContain("2500000");
    expect(log).not.toContain("2750000");
  });

  it("no row is edited or deleted, by anyone, on any connection", async () => {
    await expect(db.sql.query("update rentals.compensation set rate_centavos = 1 where id = $1", [first])).rejects.toThrow(/append-only/);
    await expect(db.sql.query("delete from rentals.compensation where id = $1", [first])).rejects.toThrow(/append-only/);
    // Since step 21 payroll_inputs refers to compensation, so the database refuses a plain truncate before the trigger is asked.
    await expect(db.sql.query("truncate rentals.compensation")).rejects.toThrow(/append-only|referenced in a foreign key/);
    await expect(db.sql.query("truncate rentals.compensation cascade")).rejects.toThrow(/append-only/);
    await expect(call("app_rentals", "update rentals.compensation set rate_centavos = 1 where id = $1", [first])).rejects.toThrow();
    for (const actor of [cast.admin, cast.payroll, cast.hr]) {
      await expect(call(actor, "update rentals.compensation set rate_centavos = 1 where id = $1", [first])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.compensation where id = $1", [first])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "insert into rentals.compensation (employee_id, effective_date, pay_type, rate_centavos) values ($1, current_date, 'daily', 1)", [worker])).rejects.toThrow(/permission denied/);
    }
  });

  it("RLS: payroll and the admin read pay; hr, the supervisor, the employee themself, a colleague, office staff, a caretaker and a tenant read none", async () => {
    for (const actor of [cast.payroll, cast.admin]) expect(await call(actor, "select 1 from rentals.compensation where employee_id = $1", [worker])).toHaveLength(2);
    for (const actor of [cast.hr, cast.supervisor, cast.employee, ...outsiders()]) {
      expect(await call(actor, "select rate_centavos from rentals.compensation")).toEqual([]);
      await expect(call(actor, "select rentals.add_compensation($1, current_date, 'daily', 100)", [worker])).rejects.toThrow(/Only payroll enters pay/);
    }
    await expect(call("anon", "select 1 from rentals.compensation")).rejects.toThrow(/permission denied/);
    await expect(call("anon", "select rentals.add_compensation($1, current_date, 'daily', 100)", [worker])).rejects.toThrow(/permission denied/);
  });

  it("checks the pay type, the amount and the employee", async () => {
    await expect(call(cast.payroll, "select rentals.add_compensation($1, current_date, 'weekly', 100)", [worker])).rejects.toThrow(/per month, per day or per hour/);
    await expect(call(cast.payroll, "select rentals.add_compensation($1, current_date, 'daily', 0)", [worker])).rejects.toThrow(/Enter the amount/);
    await expect(call(cast.payroll, "select rentals.add_compensation($1, null, 'daily', 100)", [worker])).rejects.toThrow(/date this pay starts/);
    await expect(call(cast.payroll, "select rentals.add_compensation($1, current_date, 'daily', 100)", [randomUUID()])).rejects.toThrow(/not found/);
  });
});

describe("employee_documents and the rentals-hr bucket", () => {
  const file = (employeeId: string) => `${employeeId}/${randomUUID()}.pdf`;
  let shared: string;
  let internal: string;
  let sharedPath: string;
  let internalPath: string;

  beforeAll(async () => {
    await db.pg.exec(readFileSync(fileURLToPath(new URL("../../supabase/owner-sql/hr_documents_bucket.sql", import.meta.url)), "utf8"));
    sharedPath = file(worker);
    internalPath = file(worker);
    [{ id: shared }] = await call<{ id: string }>(cast.hr, "select rentals.add_employee_document($1, 'Employment contract', 'contract', $2, true) as id", [worker, sharedPath]);
    [{ id: internal }] = await call<{ id: string }>(cast.admin, "select rentals.add_employee_document($1, 'Note to file', 'memo', $2, false) as id", [worker, internalPath]);
    await db.sql.query("insert into storage.objects (bucket_id, name) values ('rentals-hr', $1), ('rentals-hr', $2)", [sharedPath, internalPath]);
  });

  it("RLS: hr and the admin read every document; the employee reads their own shared ones; nobody else reads any", async () => {
    for (const actor of [cast.hr, cast.admin]) expect(await call(actor, "select 1 from rentals.employee_documents where employee_id = $1", [worker])).toHaveLength(2);
    expect(await call(cast.employee, "select id from rentals.employee_documents")).toEqual([{ id: shared }]);
    for (const actor of [cast.payroll, cast.supervisor, ...outsiders()]) expect(await call(actor, "select 1 from rentals.employee_documents")).toEqual([]);
    await expect(call("anon", "select 1 from rentals.employee_documents")).rejects.toThrow(/permission denied/);
  });

  it("only hr and the admin add or remove one, and never by writing the table", async () => {
    for (const actor of [cast.payroll, cast.supervisor, cast.employee, ...outsiders()]) {
      await expect(call(actor, "select rentals.add_employee_document($1, 'Sneaked in', 'other', $2)", [worker, file(worker)])).rejects.toThrow(/Only HR adds/);
      await expect(call(actor, "select rentals.remove_employee_document($1)", [shared])).rejects.toThrow(/Only HR removes/);
    }
    for (const actor of [cast.hr, cast.admin, cast.employee]) {
      await expect(call(actor, "insert into rentals.employee_documents (employee_id, title, file_path) values ($1, 'Direct', $2)", [worker, file(worker)])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.employee_documents set shared_with_employee = true where id = $1", [internal])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.employee_documents where id = $1", [internal])).rejects.toThrow(/permission denied/);
    }
    await expect(call(cast.hr, "select rentals.add_employee_document($1, 'Wrong folder', 'other', $2)", [worker, file(other)])).rejects.toThrow(/not attached/);
    await expect(call(cast.hr, "select rentals.add_employee_document($1, 'Same file', 'other', $2)", [worker, sharedPath])).rejects.toThrow(/already on a document/);
  });

  it("the files: hr and the admin open both; the employee opens the shared one only; office staff and everyone else open none", async () => {
    const opens = async (actor: Actor) => (await call<{ name: string }>(actor, "select name from storage.objects where bucket_id = 'rentals-hr' order by name")).map((row) => row.name);
    for (const actor of [cast.hr, cast.admin]) expect(await opens(actor)).toEqual([sharedPath, internalPath].sort());
    expect(await opens(cast.employee)).toEqual([sharedPath]);
    // Office staff read every file of rentals-private (0007); this bucket gives them nothing.
    for (const actor of [cast.staff, cast.payroll, cast.supervisor, cast.colleague, cast.caretaker, cast.tenant, "anon" as const]) expect(await opens(actor)).toEqual([]);
  });

  it("the files: only hr and the admin add or delete, under the folder of an employee record; nobody replaces one", async () => {
    const put = (actor: Actor, name: string) => call(actor, "insert into storage.objects (bucket_id, name) values ('rentals-hr', $1)", [name]);
    await put(cast.hr, file(other));
    await expect(put(cast.hr, `${randomUUID()}/${randomUUID()}.pdf`)).rejects.toThrow(/row-level security/);
    await expect(put(cast.hr, `${other}/notes.txt`)).rejects.toThrow(/row-level security/);
    for (const actor of [cast.staff, cast.payroll, cast.supervisor, cast.employee, cast.tenant, cast.caretaker]) {
      await expect(put(actor, file(worker))).rejects.toThrow(/row-level security/);
      expect(await call(actor, "delete from storage.objects where bucket_id = 'rentals-hr' returning name")).toEqual([]);
    }
    expect(await call(cast.admin, "update storage.objects set name = $2 where name = $1 returning name", [internalPath, file(worker)])).toEqual([]);
    // An HR document can never be put in the bucket office staff read.
    await expect(call(cast.hr, "insert into storage.objects (bucket_id, name) values ('rentals-private', $1)", [file(worker)])).rejects.toThrow(/row-level security/);
  });

  it("removing a document answers with the file name, deletes the record and writes the audit log without the title", async () => {
    expect(await call(cast.hr, "select rentals.remove_employee_document($1) as path", [internal])).toEqual([{ path: internalPath }]);
    expect(await call(cast.hr, "select 1 from rentals.employee_documents where id = $1", [internal])).toEqual([]);
    const audit = await one<{ before: Record<string, unknown> }>("select before from rentals.audit_log where action = 'employee_document.removed' and record_id = $1", [internal]);
    expect(audit.before).toEqual({ employee_id: worker, kind: "memo" });
    expect(await call(cast.hr, "delete from storage.objects where bucket_id = 'rentals-hr' and name = $1 returning name", [internalPath])).toEqual([{ name: internalPath }]);
  });
});
