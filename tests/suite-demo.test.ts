import { describe, expect, it } from "vitest";
import { METRIC_SOURCE, runPull } from "@/lib/pull";
import { demoRefusal, prepareDemo } from "@/lib/suite-demo";
import { entriesOf, makeClock, stubNetwork, suiteEnv, suiteFreshDb, testSuite } from "./suite-helpers";

// SPEC-07 section 7 and SUITE-NOTES section 9, the dashboard's side of `npm run suite:demo`.

describe("suite:demo", () => {
  it("refuses production always, and a hosted database unless ALLOW_REMOTE_RESET=1", () => {
    expect(demoRefusal({ NODE_ENV: "production" })).toMatch(/production/);
    expect(demoRefusal({ NODE_ENV: "production", ALLOW_REMOTE_RESET: "1" })).toMatch(/production/);
    expect(demoRefusal({ DATABASE_URL: "postgres://x" })).toMatch(/ALLOW_REMOTE_RESET/);
    expect(demoRefusal({ DATABASE_URL: "postgres://x", ALLOW_REMOTE_RESET: "1" })).toBeNull();
    expect(demoRefusal({ NODE_ENV: "development" })).toBeNull();
    expect(demoRefusal({})).toBeNull();
  });

  it("leaves the last completed week waiting for the pull: automatic metrics empty, hand-typed costs kept, earlier weeks untouched", async () => {
    const db = await suiteFreshDb();
    const result = await prepareDemo(db, "2026-12-15");
    expect(result).toMatchObject({ week: "2026-12-07", weeks: 26, cleared: 10 });
    expect(await db.all("select 1 from metrics")).toHaveLength(24);
    expect((await entriesOf(db, "2026-12-07")).map((e) => e.key)).toEqual(["opex_marketing", "opex_other", "opex_payroll", "opex_utilities"]);
    expect(await entriesOf(db, "2026-11-30")).toHaveLength(14);

    // One pull then fills that week automatically.
    const net = stubNetwork();
    for (const app of ["book", "stock", "shop", "hr"]) {
      const values = Object.fromEntries(Object.keys(METRIC_SOURCE).filter((key) => METRIC_SOURCE[key] === app).map((key) => [key, 5]));
      net.answer(app, () => ({ week: "2026-12-07", complete: true, values }));
    }
    await runPull(db, testSuite(db, suiteEnv(), net, makeClock()), "2026-12-07");
    const filled = await entriesOf(db, "2026-12-07");
    expect(filled).toHaveLength(21);
    expect(filled.filter((e) => e.source === "auto")).toHaveLength(17);
    expect(await db.all("select 1 from suite_outbox where status = 'failed'")).toEqual([]);
  });
});
