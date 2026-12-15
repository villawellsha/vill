// SPEC-07 section 7: `npm run suite:demo`.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { placeOrder } from "@/lib/orders";
import { SUITE_DEMO_VARIANTS, suiteDemo } from "@/lib/suite-demo";
import { linkedVariants } from "@/lib/suite-links";
import { checkout, count, testDb } from "./helpers";
import { linkedEnv, NOW, outbox, runtimeOf, stubNetwork } from "./suite-helpers";

const t = testDb();

describe("suite demo data", () => {
  it("links three seed variants that inventory's demo carries, with equal quantities and nothing waiting to be sent", async () => {
    await suiteDemo(t.db);
    // The same three SKUs and quantities as DEMO_SHOP_ITEMS in the inventory app's lib/suite-demo.ts.
    expect(await linkedVariants(t.db)).toEqual([
      { sku: "BL-HNY-250", stock: 38, pending_events: 0 },
      { sku: "BL-SOP-LAV", stock: 40, pending_events: 0 },
      { sku: "BL-SOP-UNS", stock: 25, pending_events: 0 },
    ]);
    expect(SUITE_DEMO_VARIANTS).toHaveLength(3);
    expect(await count(t.db, "products")).toBe(12);
    expect(await count(t.db, "orders")).toBe(15);
    expect(await count(t.db, "suite_outbox")).toBe(0);
  });

  it("a sale of a demo variant is reported to inventory", async () => {
    await suiteDemo(t.db);
    const soap = (await t.db.get<{ id: number }>("select id from variants where sku = 'BL-SOP-LAV'"))!.id;
    const placed = await placeOrder(t.db, checkout([{ variantId: soap, qty: 2 }]), NOW, runtimeOf("shop", linkedEnv(), stubNetwork()));
    if (!placed.ok) throw new Error(placed.message);
    expect(JSON.parse((await outbox(t.db))[0].payload)).toEqual({ code: placed.code, lines: [{ sku: "BL-SOP-LAV", quantity: 2 }] });
  });

  const run = (env: Record<string, string>) => {
    try {
      execFileSync("npx", ["tsx", "scripts/suite-demo.ts"], { env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } as unknown as NodeJS.ProcessEnv, stdio: "pipe" });
      return "ran";
    } catch (error) {
      return String((error as { stderr?: Buffer }).stderr ?? "");
    }
  };

  it("refuses to run in production, always", () => {
    expect(run({ NODE_ENV: "production", PGLITE_DIR: "/nonexistent/never-created" })).toMatch(/Refusing.*production/);
    expect(run({ NODE_ENV: "production", ALLOW_REMOTE_RESET: "1", DATABASE_URL: "postgres://nobody@127.0.0.1:1/none" })).toMatch(/Refusing.*production/);
  });

  it("refuses a hosted database unless ALLOW_REMOTE_RESET=1", () => {
    expect(run({ DATABASE_URL: "postgres://nobody@127.0.0.1:1/none" })).toMatch(/Refusing to wipe the hosted database/);
  });
});
