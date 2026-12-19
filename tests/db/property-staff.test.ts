import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Cast, type TestDb } from "../helpers/db";

let db: TestDb;
let cast: Cast;
let propertyA: string;
let propertyB: string;
let otherCaretaker: { id: string };

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  otherCaretaker = { id: await db.createUser("caretaker.b@example.test", { role: "caretaker" }) };
  [{ id: propertyA }] = await db.sql.query<{ id: string }>("insert into rentals.properties (name) values ('Property A') returning id");
  [{ id: propertyB }] = await db.sql.query<{ id: string }>("insert into rentals.properties (name) values ('Property B') returning id");
  await db.as(cast.admin, (run) =>
    run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2), ($3, $4)", [
      propertyA, cast.caretaker.id, propertyB, otherCaretaker.id,
    ]),
  );
});
afterAll(() => db.close());

const names = (actor: { id: string }) =>
  db.as(actor, (run) => run<{ name: string }>("select name from rentals.properties order by name")).then((rows) => rows.map((row) => row.name));

describe("properties: policies (minimal table; build step 4 adds the rest)", () => {
  it("staff and admin read every property", async () => {
    expect(await names(cast.staff)).toEqual(["Property A", "Property B"]);
    expect(await names(cast.admin)).toEqual(["Property A", "Property B"]);
  });

  it("a caretaker reads only the properties they are assigned to", async () => {
    expect(await names(cast.caretaker)).toEqual(["Property A"]);
    expect(await names(otherCaretaker)).toEqual(["Property B"]);
  });

  it("tenant and employee read none; a visitor sees no unlisted property and no private column", async () => {
    expect(await names(cast.tenant)).toEqual([]);
    expect(await names(cast.employee)).toEqual([]);
    // Since the public site (migration 0010) a visitor may read the public
    // columns of a property that has a listed unit. These two have none.
    expect(await db.as("anon", (run) => run("select id from rentals.properties"))).toEqual([]);
    await expect(db.as("anon", (run) => run("select * from rentals.properties"))).rejects.toThrow(/permission denied/);
  });

  for (const role of ["staff", "admin"] as const) {
    it(`${role}: can add and rename a property`, async () => {
      const [made] = await db.as(cast[role], (run) =>
        run<{ id: string; created_by: string }>("insert into rentals.properties (name) values ($1) returning id, created_by", [`Made by ${role}`]),
      );
      expect(made.created_by).toBe(cast[role].id);
      const renamed = await db.as(cast[role], (run) =>
        run("update rentals.properties set name = $2 where id = $1 returning updated_by", [made.id, `Renamed by ${role}`]),
      );
      expect(renamed).toEqual([{ updated_by: cast[role].id }]);
      await db.sql.query("delete from rentals.properties where id = $1", [made.id]);
    });
  }

  for (const role of ["tenant", "employee", "caretaker"] as const) {
    it(`${role}: cannot add or change a property`, async () => {
      await expect(
        db.as(cast[role], (run) => run("insert into rentals.properties (name) values ('Sneaked in')")),
      ).rejects.toThrow(/row-level security/);
      const changed = await db.as(cast[role], (run) => run("update rentals.properties set name = 'Hacked' returning id"));
      expect(changed).toEqual([]);
    });
  }

  for (const role of ["tenant", "employee", "caretaker", "staff", "admin"] as const) {
    it(`${role}: cannot delete a property`, async () => {
      await expect(db.as(cast[role], (run) => run("delete from rentals.properties"))).rejects.toThrow(/permission denied/);
    });
  }
});

describe("property_staff: policies", () => {
  const rows = (actor: { id: string }) =>
    db.as(actor, (run) => run<{ profile_id: string }>("select profile_id from rentals.property_staff"));

  it("staff and admin read every assignment", async () => {
    expect(await rows(cast.staff)).toHaveLength(2);
    expect(await rows(cast.admin)).toHaveLength(2);
  });

  it("a caretaker reads only their own assignments", async () => {
    expect(await rows(cast.caretaker)).toEqual([{ profile_id: cast.caretaker.id }]);
  });

  it("tenant and employee read none; a visitor sees no unlisted property and no private column", async () => {
    expect(await rows(cast.tenant)).toEqual([]);
    expect(await rows(cast.employee)).toEqual([]);
    await expect(db.as("anon", (run) => run("select id from rentals.property_staff"))).rejects.toThrow(/permission denied/);
  });

  for (const role of ["tenant", "employee", "caretaker", "staff"] as const) {
    it(`${role}: cannot assign or remove a caretaker (a caretaker cannot assign themselves)`, async () => {
      await expect(
        db.as(cast[role], (run) =>
          run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2)", [propertyB, cast.caretaker.id]),
        ),
      ).rejects.toThrow(/row-level security/);
      const removed = await db.as(cast[role], (run) => run("delete from rentals.property_staff returning id"));
      expect(removed).toEqual([]);
    });
  }

  it("nobody edits an assignment in place", async () => {
    await expect(
      db.as(cast.admin, (run) => run("update rentals.property_staff set property_id = $1", [propertyB])),
    ).rejects.toThrow(/permission denied/);
  });

  it("an admin assigns and removes; both are written to the audit log", async () => {
    const third = { id: await db.createUser("caretaker.c@example.test", { role: "caretaker" }) };
    const [made] = await db.as(cast.admin, (run) =>
      run<{ id: string }>("insert into rentals.property_staff (property_id, profile_id) values ($1, $2) returning id", [propertyA, third.id]),
    );
    expect(await names(third)).toEqual(["Property A"]);
    await db.as(cast.admin, (run) => run("delete from rentals.property_staff where id = $1", [made.id]));
    expect(await names(third)).toEqual([]);

    const audit = await db.sql.query("select actor_id, action, after, before from rentals.audit_log where record_id = $1 order by created_at, action", [made.id]);
    expect(audit).toEqual([
      { actor_id: cast.admin.id, action: "property_staff.assigned", after: { property_id: propertyA, profile_id: third.id }, before: null },
      { actor_id: cast.admin.id, action: "property_staff.removed", after: null, before: { property_id: propertyA, profile_id: third.id } },
    ]);
  });

  it("only a caretaker can be assigned, and only once per property", async () => {
    await expect(
      db.as(cast.admin, (run) => run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2)", [propertyA, cast.tenant.id])),
    ).rejects.toThrow(/Only a caretaker/);
    await expect(
      db.as(cast.admin, (run) => run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2)", [propertyA, cast.caretaker.id])),
    ).rejects.toThrow(/duplicate key/);
  });

  it("an assignment gives nothing to someone who is no longer a caretaker", async () => {
    const former = { id: await db.createUser("former@example.test", { role: "caretaker" }) };
    await db.as(cast.admin, (run) => run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2)", [propertyA, former.id]));
    expect(await names(former)).toEqual(["Property A"]);
    await db.as(cast.admin, (run) => run("select rentals.admin_set_role($1, 'tenant', 'none')", [former.id]));
    expect(await names(former)).toEqual([]);
    expect(await rows(former)).toEqual([]);
  });

  it("is_assigned_to answers for the caller only", async () => {
    const ask = (actor: { id: string } | "anon", property: string) =>
      db.as(actor, (run) => run<{ yes: boolean }>("select rentals.is_assigned_to($1) as yes", [property])).then((r) => r[0].yes);
    expect(await ask(cast.caretaker, propertyA)).toBe(true);
    expect(await ask(cast.caretaker, propertyB)).toBe(false);
    expect(await ask(cast.staff, propertyA)).toBe(false);
    expect(await ask("anon", propertyA)).toBe(false);
  });
});
