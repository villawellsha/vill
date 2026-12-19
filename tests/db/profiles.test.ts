import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Cast, type TestDb } from "../helpers/db";

let db: TestDb;
let cast: Cast;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
});
afterAll(() => db.close());

describe("profiles: created at sign-up", () => {
  it("a new login gets a profile with role tenant and hr_role none", async () => {
    const id = await db.createUser("new.person@example.test", { meta: { full_name: "New Person" } });
    const [profile] = await db.sql.query("select * from rentals.profiles where id = $1", [id]);
    expect(profile).toMatchObject({
      id,
      email: "new.person@example.test",
      full_name: "New Person",
      role: "tenant",
      hr_role: "none",
    });
  });

  it("ignores a role sent in the sign-up data", async () => {
    const id = await db.createUser("sneaky@example.test", {
      meta: { full_name: "Sneaky", role: "admin", hr_role: "payroll" },
    });
    const [profile] = await db.sql.query("select role, hr_role from rentals.profiles where id = $1", [id]);
    expect(profile).toEqual({ role: "tenant", hr_role: "none" });
  });

  it("keeps the profile email in step with the login email", async () => {
    const id = await db.createUser("old.address@example.test");
    await db.sql.query("update auth.users set email = 'new.address@example.test' where id = $1", [id]);
    const [profile] = await db.sql.query("select email from rentals.profiles where id = $1", [id]);
    expect(profile).toEqual({ email: "new.address@example.test" });
  });

  it("refuses a role outside the five, and an hr_role outside the four", async () => {
    await expect(
      db.sql.query("update rentals.profiles set role = 'owner' where id = $1", [cast.tenant.id]),
    ).rejects.toThrow(/profiles_role_check/);
    await expect(
      db.sql.query("update rentals.profiles set hr_role = 'boss' where id = $1", [cast.tenant.id]),
    ).rejects.toThrow(/profiles_hr_role_check/);
  });

  it("ensure_profile gives a login without a profile one, as tenant, and changes nothing otherwise", async () => {
    const id = await db.createUser("orphan@example.test");
    await db.sql.query("delete from rentals.profiles where id = $1", [id]);
    await db.as({ id }, (run) => run("select rentals.ensure_profile()"));
    const [made] = await db.sql.query("select email, role from rentals.profiles where id = $1", [id]);
    expect(made).toEqual({ email: "orphan@example.test", role: "tenant" });

    await db.as(cast.staff, (run) => run("select rentals.ensure_profile()"));
    const [kept] = await db.sql.query("select role from rentals.profiles where id = $1", [cast.staff.id]);
    expect(kept).toEqual({ role: "staff" });
  });
});

describe("profiles: policies", () => {
  it("a visitor who is not signed in cannot read profiles", async () => {
    await expect(db.as("anon", (run) => run("select id from rentals.profiles"))).rejects.toThrow(/permission denied/);
  });

  for (const role of ["tenant", "employee", "caretaker"] as const) {
    it(`${role}: reads only their own profile`, async () => {
      const rows = await db.as(cast[role], (run) => run<{ id: string }>("select id from rentals.profiles"));
      expect(rows.map((row) => row.id)).toEqual([cast[role].id]);
    });

    it(`${role}: can change their own name and mobile`, async () => {
      const rows = await db.as(cast[role], (run) =>
        run("update rentals.profiles set full_name = 'Own Name', mobile = '0917 000 0000' where id = $1 returning full_name, updated_by", [
          cast[role].id,
        ]),
      );
      expect(rows).toEqual([{ full_name: "Own Name", updated_by: cast[role].id }]);
    });

    it(`${role}: cannot change their own role, hr_role or email`, async () => {
      for (const column of ["role = 'admin'", "hr_role = 'payroll'", "email = 'x@example.test'"]) {
        await expect(
          db.as(cast[role], (run) => run(`update rentals.profiles set ${column} where id = $1`, [cast[role].id])),
        ).rejects.toThrow(/permission denied/);
      }
    });

    it(`${role}: cannot change someone else's profile`, async () => {
      const rows = await db.as(cast[role], (run) =>
        run("update rentals.profiles set full_name = 'Hacked' where id = $1 returning id", [cast.admin.id]),
      );
      expect(rows).toEqual([]);
    });

    it(`${role}: cannot add or delete a profile`, async () => {
      await expect(
        db.as(cast[role], (run) => run("insert into rentals.profiles (id) values (gen_random_uuid())")),
      ).rejects.toThrow(/permission denied/);
      await expect(
        db.as(cast[role], (run) => run("delete from rentals.profiles where id = $1", [cast[role].id])),
      ).rejects.toThrow(/permission denied/);
    });
  }

  for (const role of ["staff", "admin"] as const) {
    it(`${role}: reads every profile`, async () => {
      const [all] = await db.sql.query<{ n: number }>("select count(*)::int as n from rentals.profiles");
      const rows = await db.as(cast[role], (run) => run("select id from rentals.profiles"));
      expect(rows).toHaveLength(all.n);
      expect(all.n).toBeGreaterThanOrEqual(5);
    });

    it(`${role}: cannot write a role directly, only through the role function`, async () => {
      await expect(
        db.as(cast[role], (run) => run("update rentals.profiles set role = 'staff' where id = $1", [cast.tenant.id])),
      ).rejects.toThrow(/permission denied/);
    });

    it(`${role}: cannot change someone else's name, add or delete a profile`, async () => {
      const rows = await db.as(cast[role], (run) =>
        run("update rentals.profiles set full_name = 'Renamed' where id = $1 returning id", [cast.tenant.id]),
      );
      expect(rows).toEqual([]);
      await expect(
        db.as(cast[role], (run) => run("insert into rentals.profiles (id) values (gen_random_uuid())")),
      ).rejects.toThrow(/permission denied/);
      await expect(
        db.as(cast[role], (run) => run("delete from rentals.profiles where id = $1", [cast.tenant.id])),
      ).rejects.toThrow(/permission denied/);
    });
  }
});

describe("role helpers", () => {
  it("answer for the caller only", async () => {
    const answers: Record<string, unknown> = {};
    for (const role of ["tenant", "employee", "caretaker", "staff", "admin"] as const) {
      const [row] = await db.as(cast[role], (run) =>
        run("select rentals.auth_role() as role, rentals.is_admin() as admin, rentals.is_staff() as office"),
      );
      answers[role] = row;
    }
    expect(answers).toEqual({
      tenant: { role: "tenant", admin: false, office: false },
      employee: { role: "employee", admin: false, office: false },
      caretaker: { role: "caretaker", admin: false, office: false },
      staff: { role: "staff", admin: false, office: true },
      admin: { role: "admin", admin: true, office: true },
    });
  });

  it("say no for a visitor", async () => {
    const [row] = await db.as("anon", (run) =>
      run("select rentals.auth_role() as role, rentals.is_admin() as admin, rentals.is_staff() as office, rentals.has_hr_role('hr') as hr"),
    );
    expect(row).toEqual({ role: null, admin: false, office: false, hr: false });
  });

  it("has_hr_role: admin holds every hr_role, others only their own", async () => {
    const hr = { id: await db.createUser("hr.person@example.test", { role: "employee", hrRole: "hr" }) };
    const ask = (actor: { id: string }) =>
      db.as(actor, (run) =>
        run("select rentals.has_hr_role('hr') as hr, rentals.has_hr_role('payroll') as payroll, rentals.has_hr_role('supervisor') as supervisor"),
      );
    expect(await ask(cast.admin)).toEqual([{ hr: true, payroll: true, supervisor: true }]);
    expect(await ask(hr)).toEqual([{ hr: true, payroll: false, supervisor: false }]);
    expect(await ask(cast.staff)).toEqual([{ hr: false, payroll: false, supervisor: false }]);
  });

  it("a forged role claim in the token changes nothing", async () => {
    await db.pg.exec("begin");
    try {
      await db.pg.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: cast.tenant.id, role: "authenticated", user_role: "admin", app_metadata: { role: "admin" } }),
      ]);
      await db.pg.exec("set local role authenticated");
      const result = await db.pg.query("select rentals.auth_role() as role, rentals.is_admin() as admin");
      expect(result.rows).toEqual([{ role: "tenant", admin: false }]);
    } finally {
      await db.pg.exec("rollback");
    }
  });
});
