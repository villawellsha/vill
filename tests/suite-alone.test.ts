// SPEC-07 section 8, test 15: standing alone. With every SUITE_URL_* unset the
// app makes no outbound request and queues nothing, whatever page or posting
// runs. (The original 48 tests run unchanged in the same suite.)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { finishedPrompts, pickerBookings } from "@/lib/bookings";
import { createItem } from "@/lib/items";
import { setUnitWholeOnly } from "@/lib/settings";
import { reconcile } from "@/lib/shop";
import { postAdjustment, postCount, postReceipt, postUse, saveCountLine, startCount } from "@/lib/stock";
import { healthRoute } from "@/lib/suite/routes";
import { defineSuite } from "@/lib/suite/suite";
import { anyLink, suiteDb, suiteRuntime } from "@/lib/suite-link";
import { loadReconciliation, staffNames } from "@/lib/suite-reads";
import { createSchema, emptySchema, getMeta, SCHEMA_VERSION } from "@/lib/db-core";
import { openPglite } from "@/lib/db-pglite";
import { emptyDb, fixture, OWNER, STAFF } from "./helpers";
import { SCHEMA as SCHEMA_V1 } from "./fixtures/schema-v1";

const q = (n: number) => n * 1000;
const saved = { ...process.env };
let fetched: string[];

beforeEach(() => {
  for (const key of Object.keys(process.env)) if (key.startsWith("SUITE_") || key === "CRON_SECRET") delete process.env[key];
  fetched = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    fetched.push(String(input));
    throw new Error("No outbound request is allowed in this test.");
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(process.env, saved);
});

describe("SPEC-07 test 15: standing alone", () => {
  it("with every SUITE_URL_* unset nothing is asked, queued or sent", async () => {
    const f = await fixture();
    // Exactly what the app builds at run time: settings from the environment, the real fetch.
    const suite = defineSuite({ app: "stock", version: "0.1.0", db: () => suiteDb(f.db), schedule: (task) => void task() });
    expect(anyLink()).toBe(false);

    // Postings on an item that is sold in the shop.
    await setUnitWholeOnly(f.db, OWNER, f.pc, true);
    const soap = await createItem(f.db, OWNER, { sku: "SOAP-01", name: "Soap", categoryId: f.amenities, unitId: f.pc, kind: "consumable", minOnHand: 0, storageNote: null, soldInShop: true });
    await postReceipt(f.db, STAFF, { lines: [{ itemId: soap, qty: q(10), unitCost: 40 }] });
    await postAdjustment(f.db, OWNER, { itemId: soap, qtyDelta: q(-1), reason: "lost" });
    await postUse(f.db, STAFF, { purpose: "guest_rooms", refNo: "VW-2612-0001", lines: [{ itemId: soap, qty: q(1) }] });
    const count = await startCount(f.db, STAFF, { scope: "all" });
    await saveCountLine(f.db, count.sessionId, soap, q(7));
    await postCount(f.db, STAFF, count.sessionId);
    expect(await f.db.all("select * from suite_outbox")).toEqual([]);

    // What the pages read.
    expect(await staffNames(suite)).toEqual({ names: [], asOf: null, stale: false }); // login: the plain name box
    expect(await pickerBookings(f.db, "2026-12-15")).toEqual([]); // use: the plain reference box
    expect(await finishedPrompts(f.db)).toEqual([]); // home: no prompt
    const reconciliation = await loadReconciliation(suite, f.db);
    expect(reconciliation.linkOn).toBe(false);
    await expect(reconcile(f.db, suiteRuntime(), OWNER, soap, "inventory")).rejects.toThrow(/switched off/i);

    // The status page, its two buttons, the banner count and a delivery run.
    const status = await suite.status({ check: true });
    expect(status).toMatchObject({ enabled: false, neighbours: [], pending: 0, failed: 0 });
    expect(await suite.failedEvents()).toBe(0);
    expect(await suite.drain()).toMatchObject({ sent: 0 });
    suite.drainLater();
    expect((await suite.retryNow()).requeued).toBe(0);
    expect((await suite.sendTest("shop")).ok).toBe(false);

    // And with SUITE_SECRET unset every suite endpoint answers 401.
    expect((await healthRoute(suite)(new Request("https://stock.test/api/suite/health"))).status).toBe(401);

    expect(fetched).toEqual([]);
    expect(await f.db.all("select * from suite_outbox")).toEqual([]);
    expect(await f.db.all("select * from suite_cache")).toEqual([]);
  });
});

describe("the schema change for the suite links", () => {
  it("a database from before the links gains the new columns and tables without losing a row", async () => {
    const db = await openPglite();
    await emptySchema(db);
    await db.script(SCHEMA_V1);
    await db.run("insert into app_meta (key, value) values ('schema_version', '1')");
    await db.run("insert into categories (name) values ('Guest Amenities')");
    await db.run("insert into units (name) values ('pc'), ('kg')");
    await db.run("insert into items (sku, name, category_id, unit_id, kind, qty, avg_cost, created_at) values ('AMN-0001', 'Soap', 1, 1, 'consumable', 3000, 5, '2026-12-01T00:00:00.000Z')");
    await db.run(
      "insert into movements (item_id, type, qty_delta, unit_cost, doc_no, purpose, actor, actor_name, created_at) values (1, 'receive', 5000, 5, 'RCV-2612-0001', null, 'owner', 'Olive', '2026-12-01T00:00:00.000Z'), (1, 'use', -2000, 5, 'USE-2612-0001', 'pool', 'staff', 'Sam', '2026-12-02T00:00:00.000Z')",
    );

    await createSchema(db);
    await createSchema(db); // and it is safe to run again
    expect(await getMeta(db, "schema_version")).toBe(SCHEMA_VERSION);
    expect(await db.all("select id, sku, qty, sold_in_shop from items")).toEqual([{ id: 1, sku: "AMN-0001", qty: 3000, sold_in_shop: false }]);
    expect(await db.all("select type, qty_delta, purpose, booking_code from movements order by id")).toEqual([
      { type: "receive", qty_delta: 5000, purpose: null, booking_code: null },
      { type: "use", qty_delta: -2000, purpose: "pool", booking_code: null },
    ]);
    // Units plainly counted in whole numbers are marked so; the rest keep decimals.
    expect(await db.all("select name, whole_only from units order by id")).toEqual([{ name: "pc", whole_only: true }, { name: "kg", whole_only: false }]);
    // The new purpose is accepted, the ledger is still immutable, and the kit's tables exist.
    await db.run("insert into movements (item_id, type, qty_delta, unit_cost, doc_no, purpose, actor, actor_name, created_at) values (1, 'use', -1000, 5, 'USE-2612-0002', 'shop_sale', 'owner', 'Shop (automatic)', '2026-12-03T00:00:00.000Z')");
    await expect(db.run("update movements set qty_delta = 1 where id = 1")).rejects.toThrow(/immutable/i);
    for (const table of ["bookings_ref", "shop_shortfalls", "suite_outbox", "suite_inbox", "suite_nonces", "suite_cache", "suite_checks"]) {
      expect(await db.all(`select * from ${table}`), table).toEqual([]);
    }
    // A fresh database keeps decimals everywhere until the owner says otherwise.
    const fresh = await emptyDb();
    await fresh.run("insert into units (name) values ('pc')");
    expect(await fresh.all("select whole_only from units")).toEqual([{ whole_only: false }]);
  });
});
