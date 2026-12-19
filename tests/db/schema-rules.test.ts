import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, migrationFiles, type TestDb } from "../helpers/db";

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(() => db.close());

describe("rules every migration must keep", () => {
  it("every table in schema rentals has Row Level Security switched on", async () => {
    const rows = await db.sql.query<{ relname: string; relrowsecurity: boolean }>(
      `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'rentals' and c.relkind = 'r' order by 1`,
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((row) => !row.relrowsecurity)).toEqual([]);
  });

  it("every table has id uuid, created_at and updated_at", async () => {
    const rows = await db.sql.query<{ table_name: string; missing: string }>(
      `select t.table_name, need.col as missing
       from information_schema.tables t
       cross join (values ('id'), ('created_at'), ('updated_at')) as need(col)
       where t.table_schema = 'rentals' and t.table_type = 'BASE TABLE'
         and not exists (select 1 from information_schema.columns c
                         where c.table_schema = 'rentals' and c.table_name = t.table_name and c.column_name = need.col)`,
    );
    expect(rows).toEqual([]);
  });

  it("every security-definer function has a fixed, empty search_path", async () => {
    const rows = await db.sql.query<{ proname: string; proconfig: string[] | null }>(
      `select p.proname, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'rentals' and p.prosecdef`,
    );
    expect(rows.length).toBeGreaterThan(0);
    const loose = rows.filter((row) => !(row.proconfig ?? []).some((entry) => /^search_path=("")?$/.test(entry)));
    expect(loose.map((row) => row.proname)).toEqual([]);
  });

  it("no function in schema rentals can be run by PUBLIC", async () => {
    const rows = await db.sql.query<{ proname: string }>(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'rentals' and has_function_privilege('public', p.oid, 'execute')`,
    );
    expect(rows).toEqual([]);
  });

  it("no table in schema rentals grants anything to PUBLIC, and service_role is not used", async () => {
    const rows = await db.sql.query(
      `select table_name, grantee, privilege_type from information_schema.role_table_grants
       where table_schema = 'rentals' and grantee in ('PUBLIC', 'service_role')`,
    );
    expect(rows).toEqual([]);
  });

  it("migrations are numbered, never create a schema, and never name another app's schema", () => {
    const files = migrationFiles();
    expect(files.length).toBeGreaterThan(0);
    files.forEach((file, index) => {
      expect(file).toMatch(new RegExp(`^${String(index + 1).padStart(4, "0")}_[a-z0-9_]+\\.sql$`));
      const text = readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url), "utf8")
        .replace(/--.*$/gm, "");
      expect(text, file).not.toMatch(/create\s+schema/i);
      expect(text, file).not.toMatch(/\b(hr|shop|booking|stock|kpi|public)\.[a-z_]+\s*\(/i);
      expect(text, file).not.toMatch(/\b(from|join|into|update|table|on)\s+(hr|shop|booking|stock|kpi|public)\./i);
      expect(text, file).not.toMatch(/alter\s+table\s+(auth|storage)\./i);
    });
  });

  it("migrations can be applied a second time without error", async () => {
    for (const file of migrationFiles()) {
      const text = readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url), "utf8");
      await expect(db.pg.exec(text), file).resolves.toBeDefined();
    }
  });
});
