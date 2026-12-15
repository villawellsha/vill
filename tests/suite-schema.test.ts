// The suite kit's tables are added to a database that already holds data
// (the deployed one was created before SPEC-07), without touching that data.
import { describe, expect, it } from "vitest";
import { all, get, run } from "@/lib/db-core";
import { ensureSchema, openPglite } from "@/lib/db-open";
import { SUITE_TABLES } from "@/lib/suite/schema";
import { TODAY } from "./helpers";

describe("suite tables", () => {
  it("are created on a fresh database, and added to an existing one on its next boot", async () => {
    const { db, close } = await openPglite(null, "hr");
    await ensureSchema(db, "hr", { seed: true, today: TODAY });
    const tables = async () => (await all<{ name: string }>(db, "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'hr'")).map((t) => t.name);
    for (const table of SUITE_TABLES) expect(await tables()).toContain(table);
    expect(await get(db, "SELECT COUNT(*)::int AS n FROM pg_tables WHERE schemaname = 'public'")).toEqual({ n: 0 });

    // Put it back the way a database from before SPEC-07 looks: version 1, no suite tables, edited data.
    for (const table of SUITE_TABLES) await run(db, `DROP TABLE ${table}`);
    await run(db, "UPDATE app_meta SET schema_version = 1");
    await run(db, "UPDATE settings SET value = 'Edited by the owner' WHERE key = 'company_name'");
    await run(db, "DELETE FROM attendance");

    await ensureSchema(db, "hr", { seed: true, today: TODAY });
    for (const table of SUITE_TABLES) expect(await tables()).toContain(table);
    expect(await get(db, "SELECT schema_version FROM app_meta")).toEqual({ schema_version: 2 });
    // Nothing was seeded again and nothing the owner changed was lost.
    expect(await get(db, "SELECT COUNT(*)::int AS n FROM employees")).toEqual({ n: 12 });
    expect(await get(db, "SELECT COUNT(*)::int AS n FROM attendance")).toEqual({ n: 0 });
    expect(await get(db, "SELECT value FROM settings WHERE key = 'company_name'")).toEqual({ value: "Edited by the owner" });
    await close();
  });
});
