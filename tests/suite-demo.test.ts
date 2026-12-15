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
  it("adds three variants linked to inventory's demo items, with inventory's quantities and nothing waiting to be sent", async () => {
    await suiteDemo(t.db);
    expect(await linkedVariants(t.db)).toEqual([
      { sku: "AMN-0006", stock: 60, pending_events: 0 },
      { sku: "CLN-0006", stock: 36, pending_events: 0 },
      { sku: "KIT-0006", stock: 10, pending_events: 0 },
    ]);
    expect(SUITE_DEMO_VARIANTS).toHaveLength(3);
    expect(await count(t.db, "orders")).toBe(15);
    expect(await count(t.db, "suite_outbox")).toBe(0);
  });

  it("a sale of a demo variant is reported to inventory", async () => {
    await suiteDemo(t.db);
    const tea = (await t.db.get<{ id: number }>("select id from variants where sku = 'KIT-0006'"))!.id;
    const placed = await placeOrder(t.db, checkout([{ variantId: tea, qty: 2 }]), NOW, runtimeOf("shop", linkedEnv(), stubNetwork()));
    if (!placed.ok) throw new Error(placed.message);
    expect(JSON.parse((await outbox(t.db))[0].payload)).toEqual({ code: placed.code, lines: [{ sku: "KIT-0006", quantity: 2 }] });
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
