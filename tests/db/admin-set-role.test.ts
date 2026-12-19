import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Cast, type TestDb } from "../helpers/db";

let db: TestDb;
let cast: Cast;

beforeEach(async () => {
  db = await createTestDb();
  cast = await createCast(db);
});
afterAll(() => db?.close());

const setRole = (actor: Parameters<TestDb["as"]>[0], target: string, role: string, hrRole: string) =>
  db.as(actor, (run) => run<{ result: Record<string, unknown> }>("select rentals.admin_set_role($1, $2, $3) as result", [target, role, hrRole]));

const auditCount = async () =>
  (await db.sql.query<{ n: number }>("select count(*)::int as n from rentals.audit_log"))[0].n;

const roleOf = async (id: string) => (await db.sql.query("select role, hr_role from rentals.profiles where id = $1", [id]))[0];

describe("admin_set_role", () => {
  it("an admin can change a person's role and hr_role", async () => {
    const [{ result }] = await setRole(cast.admin, cast.tenant.id, "caretaker", "supervisor");
    expect(result).toMatchObject({ id: cast.tenant.id, role: "caretaker", hr_role: "supervisor", changed: true });
    expect(await roleOf(cast.tenant.id)).toEqual({ role: "caretaker", hr_role: "supervisor" });
  });

  it("writes one audit row with who, what, the record, and the values before and after", async () => {
    await setRole(cast.admin, cast.tenant.id, "staff", "hr");
    const rows = await db.sql.query(
      "select actor_id, actor_role, action, table_name, record_id, before, after from rentals.audit_log where record_id = $1",
      [cast.tenant.id],
    );
    expect(rows).toEqual([
      {
        actor_id: cast.admin.id,
        actor_role: "admin",
        action: "profile.role_changed",
        table_name: "profiles",
        record_id: cast.tenant.id,
        before: { role: "tenant", hr_role: "none" },
        after: { role: "staff", hr_role: "hr" },
      },
    ]);
  });

  it("writes nothing when nothing changes", async () => {
    const before = await auditCount();
    const [{ result }] = await setRole(cast.admin, cast.staff.id, "staff", "none");
    expect(result).toMatchObject({ changed: false });
    expect(await auditCount()).toBe(before);
  });

  for (const role of ["tenant", "employee", "caretaker", "staff"] as const) {
    it(`${role}: cannot change a role, their own or anyone's`, async () => {
      const before = await auditCount();
      await expect(setRole(cast[role], cast[role].id, "admin", "none")).rejects.toThrow(/Only an admin/);
      await expect(setRole(cast[role], cast.tenant.id, "staff", "none")).rejects.toThrow(/Only an admin/);
      expect(await roleOf(cast[role].id)).toEqual({ role, hr_role: "none" });
      expect(await auditCount()).toBe(before);
    });
  }

  it("a visitor cannot call it", async () => {
    await expect(setRole("anon", cast.tenant.id, "admin", "none")).rejects.toThrow(/permission denied/);
  });

  it("an hr_role does not make someone an admin", async () => {
    const hr = { id: await db.createUser("payroll@example.test", { role: "staff", hrRole: "payroll" }) };
    await expect(setRole(hr, cast.tenant.id, "staff", "none")).rejects.toThrow(/Only an admin/);
  });

  it("refuses an unknown role, an unknown hr_role and an unknown person", async () => {
    await expect(setRole(cast.admin, cast.tenant.id, "owner", "none")).rejects.toThrow(/Unknown role/);
    await expect(setRole(cast.admin, cast.tenant.id, "staff", "boss")).rejects.toThrow(/Unknown HR role/);
    await expect(
      setRole(cast.admin, "00000000-0000-0000-0000-000000000000", "staff", "none"),
    ).rejects.toThrow(/No such person/);
  });

  it("cannot remove the last admin", async () => {
    await expect(setRole(cast.admin, cast.admin.id, "staff", "none")).rejects.toThrow(/last admin/);
    expect(await roleOf(cast.admin.id)).toEqual({ role: "admin", hr_role: "none" });
  });

  it("can remove an admin while another remains, then not the remaining one", async () => {
    await setRole(cast.admin, cast.staff.id, "admin", "none");
    await setRole(cast.staff, cast.admin.id, "tenant", "none");
    expect(await roleOf(cast.admin.id)).toEqual({ role: "tenant", hr_role: "none" });
    await expect(setRole(cast.staff, cast.staff.id, "staff", "none")).rejects.toThrow(/last admin/);
  });

  it("the last admin is protected on every path: a direct privileged update, and deleting the login", async () => {
    await expect(
      db.as("app_rentals", (run) => run("update rentals.profiles set role = 'tenant' where id = $1", [cast.admin.id])),
    ).rejects.toThrow(/last admin/);
    await expect(db.sql.query("delete from auth.users where id = $1", [cast.admin.id])).rejects.toThrow(/last admin/);
  });

  it("a role changed outside the function (the first-admin statement) is still written to the log", async () => {
    await db.sql.query("update rentals.profiles set role = 'admin' where email = 'tenant@example.test'");
    const rows = await db.sql.query("select actor_id, before, after from rentals.audit_log where record_id = $1", [
      cast.tenant.id,
    ]);
    expect(rows).toEqual([
      { actor_id: null, before: { role: "tenant", hr_role: "none" }, after: { role: "admin", hr_role: "none" } },
    ]);
  });
});
