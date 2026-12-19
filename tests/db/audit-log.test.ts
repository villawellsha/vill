import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Cast, type TestDb } from "../helpers/db";

let db: TestDb;
let cast: Cast;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  await db.sql.query(
    "insert into rentals.audit_log (action, table_name, record_id, after) values ('test.seed', 'profiles', 'r1', '{\"a\":1}')",
  );
});
afterAll(() => db.close());

describe("audit_log is append-only", () => {
  it("refuses update, even for the database owner", async () => {
    await expect(db.sql.query("update rentals.audit_log set action = 'changed'")).rejects.toThrow(/append-only/);
  });

  it("refuses delete, even for the database owner", async () => {
    await expect(db.sql.query("delete from rentals.audit_log")).rejects.toThrow(/append-only/);
  });

  it("refuses truncate", async () => {
    await expect(db.sql.query("truncate rentals.audit_log")).rejects.toThrow(/append-only/);
  });

  it("refuses update and delete from the privileged app role", async () => {
    await expect(db.as("app_rentals", (run) => run("update rentals.audit_log set note = 'x'"))).rejects.toThrow(
      /append-only|permission denied/,
    );
    await expect(db.as("app_rentals", (run) => run("delete from rentals.audit_log"))).rejects.toThrow(
      /append-only|permission denied/,
    );
  });

  it("still holds the row", async () => {
    const rows = await db.sql.query("select action from rentals.audit_log where action = 'test.seed'");
    expect(rows).toEqual([{ action: "test.seed" }]);
  });
});

describe("audit_log: policies", () => {
  it("admin reads the log", async () => {
    const rows = await db.as(cast.admin, (run) => run("select action from rentals.audit_log where action = 'test.seed'"));
    expect(rows).toHaveLength(1);
  });

  for (const role of ["tenant", "employee", "caretaker", "staff"] as const) {
    it(`${role}: reads nothing`, async () => {
      const rows = await db.as(cast[role], (run) => run("select id from rentals.audit_log"));
      expect(rows).toEqual([]);
    });
  }

  for (const role of ["tenant", "employee", "caretaker", "staff", "admin"] as const) {
    it(`${role}: cannot write the log directly, or call the internal writer`, async () => {
      await expect(
        db.as(cast[role], (run) => run("insert into rentals.audit_log (action) values ('forged')")),
      ).rejects.toThrow(/permission denied/);
      await expect(
        db.as(cast[role], (run) => run("select rentals.audit_write('forged', 'profiles', 'x', null, null)")),
      ).rejects.toThrow(/permission denied/);
    });
  }

  it("a visitor cannot read or write the log", async () => {
    await expect(db.as("anon", (run) => run("select id from rentals.audit_log"))).rejects.toThrow(/permission denied/);
    await expect(
      db.as("anon", (run) => run("insert into rentals.audit_log (action) values ('forged')")),
    ).rejects.toThrow(/permission denied/);
  });

  it("the privileged app role can add and read rows", async () => {
    await db.as("app_rentals", (run) =>
      run("select rentals.audit_write('test.privileged', 'settings', 'k', '{\"v\":1}'::jsonb, '{\"v\":2}'::jsonb)"),
    );
    const rows = await db.as("app_rentals", (run) =>
      run("select actor_id, before, after from rentals.audit_log where action = 'test.privileged'"),
    );
    expect(rows).toEqual([{ actor_id: null, before: { v: 1 }, after: { v: 2 } }]);
  });
});
