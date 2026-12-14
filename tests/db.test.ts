import { describe, expect, it } from "vitest";
import { ensureSchemaExists, resetSchema, type Db } from "@/lib/db-core";
import { seed } from "@/lib/seed";
import { freshDb } from "./helpers";

describe("schema handling", () => {
  it("creates the schema only when pg_namespace does not have it", async () => {
    const statements: string[] = [];
    const fake = (found: boolean): Pick<Db, "get" | "run"> => ({
      get: async <T>(sql: string) => {
        statements.push(sql);
        return (found ? { found: 1 } : undefined) as T | undefined;
      },
      run: async (sql: string) => {
        statements.push(sql);
        return { rowCount: 0 };
      },
    });
    await ensureSchemaExists(fake(true), "kpi");
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain("pg_namespace");
    await ensureSchemaExists(fake(false), "kpi");
    expect(statements[2]).toBe("create schema kpi");
    expect(statements.join("\n")).not.toMatch(/if not exists/i);
  });

  it("reset empties the app's own schema without dropping it, and leaves other schemas alone", async () => {
    const db = await freshDb();
    await seed(db, "2026-12-14");
    await db.run("create schema if not exists other_app");
    await db.run("create table if not exists other_app.keep_me (id integer)");
    const oid = async () => (await db.get<{ oid: number }>("select oid::int as oid from pg_namespace where nspname = 'kpi'"))!.oid;
    const before = await oid();
    await resetSchema(db);
    expect(await oid()).toBe(before); // the same schema, not a recreated one
    expect(await db.all("select 1 from entries")).toHaveLength(0);
    expect(await db.all("select 1 from metrics")).toHaveLength(17);
    expect(await db.all("select 1 from pg_tables where schemaname = 'other_app' and tablename = 'keep_me'")).toHaveLength(1);
    // The derived-entry trigger is back after the rebuild.
    await expect(db.run("insert into entries (metric_id, week_start, value, source) select id, '2026-12-07', 1, 'manual' from metrics where key = 'conversion_pct'")).rejects.toThrow(/derived/);
    // And it seeds cleanly again.
    await seed(db, "2026-12-14");
    expect(await db.all("select distinct week_start from entries")).toHaveLength(26);
  });
});
