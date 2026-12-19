import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, migrationFiles, type TestDb } from "../helpers/db";

const SEED = readFileSync(new URL("../../scripts/dev-only-seed.sql", import.meta.url), "utf8");

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
afterAll(() => db.close());

const count = (table: string) => db.sql.query<{ n: number }>(`select count(*)::int as n from rentals.${table}`).then((rows) => rows[0].n);

describe("no invented business data in the product", () => {
  it("the migrations create no owner, property, unit, bed, photo, lease or reservation", async () => {
    for (const table of ["owners", "properties", "units", "beds", "unit_media", "leases", "reservations", "favorites", "status_log"]) {
      expect(await count(table), table).toBe(0);
    }
  });

  it("no migration inserts into an inventory table", () => {
    for (const file of migrationFiles()) {
      // Function bodies ($$ … $$) are left out: a rule such as "staff hold a
      // place" writes its row when a person uses it, not when the migration
      // runs. The row counts in the test above cover what a migration leaves.
      const text = readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url), "utf8")
        .replace(/--.*$/gm, "")
        .replace(/\$\$[\s\S]*?\$\$/g, "");
      expect(text, file).not.toMatch(/insert\s+into\s+rentals\.(owners|properties|units|beds|unit_media|leases|reservations)\b/i);
    }
  });
});

describe("the dev-only seed script", () => {
  it("refuses to run against a hosted database, and leaves nothing behind", async () => {
    await db.pg.exec("create role supabase_admin nologin");
    await expect(db.pg.exec(SEED)).rejects.toThrow(/dev-only seed refused: this is a Supabase-hosted database/);
    expect(await count("properties")).toBe(0);
    expect(await count("owners")).toBe(0);
    await db.pg.exec("drop role supabase_admin");
  });

  it("on a local database it adds sample inventory through the same rules as the app, all marked as sample", async () => {
    await db.pg.exec(SEED);
    const names = await db.sql.query<{ name: string }>("select name from rentals.properties union all select name from rentals.units union all select name from rentals.owners");
    expect(names.length).toBeGreaterThan(5);
    for (const row of names) expect(row.name).toMatch(/\(sample\)$/);
    const listed = await db.as("anon", (run) => run<{ title: string }>("select title from rentals.listings order by title"));
    expect(listed.map((row) => row.title)).toEqual([
      "Corner shop space (sample)",
      "Shared room (sample) · Lower bunk by the window",
      "Shared room (sample) · Upper bunk by the window",
      "Studio apartment (sample)",
      "Two-bedroom house (sample)",
    ]);
  });

  it("refuses to run twice", async () => {
    await expect(db.pg.exec(SEED)).rejects.toThrow(/already here/);
  });

  it("is not in the migrations folder and says DEV ONLY first", () => {
    expect(SEED.startsWith("-- DEV ONLY")).toBe(true);
    expect(migrationFiles().some((file) => /seed/i.test(file))).toBe(false);
  });
});
