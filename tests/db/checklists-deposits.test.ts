import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { depositHeld, gotWorse } from "@/lib/checklists/constants";
import { SETTINGS } from "@/lib/settings";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { makeProperty } from "../helpers/inventory";
import { leasing } from "../helpers/leasing";

/** Build step 15: checklists and deposits (rules 14, 19 to 22, 25 to 27, 41, 49). Everything here is made up for the test. */

let db: TestDb;
let cast: Cast;
let property: string;
let otherCaretaker: { id: string };
let kit: ReturnType<typeof leasing>;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  property = await makeProperty(db, "Test Property A");
  const other = await makeProperty(db, "Test Property B");
  otherCaretaker = { id: await db.createUser("caretaker.b@example.test", { role: "caretaker" }) };
  await db.as(cast.admin, (run) => run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2), ($3, $4)", [property, cast.caretaker.id, other, otherCaretaker.id]));
  await db.sql.query(`update rentals.settings set value = '"Walls\\nFloor\\n\\nwalls"'::jsonb where key = 'checklist_areas'`);
  kit = leasing(db, cast, property);
});
afterAll(() => db.close());

const call = <T = Record<string, string>>(actor: Actor, text: string, params: unknown[] = []) => db.as(actor, (run) => run<T>(text, params));
const one = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await db.sql.query<T>(text, params))[0];
const photo = (who: { id: string }) => `${who.id}/checklists/${randomUUID()}.jpg`;
const inspectionOf = async (leaseId: string, kind: string) => (await one<{ id: string }>("select id from rentals.inspections where lease_id = $1 and kind = $2", [leaseId, kind]))?.id;
type Item = { id: string; label: string; asset_id: string | null; condition: string | null; move_in_condition: string | null; damage: number; photos: string[] };
const itemsOf = (inspectionId: string) =>
  db.sql.query<Item>("select id, label, asset_id, condition, move_in_condition, damage_centavos::int as damage, photos from rentals.inspection_items where inspection_id = $1 order by sort_order", [inspectionId]);
const save = (actor: { id: string }, itemId: string, condition: string | null, photos?: string[]) =>
  call(actor, "select rentals.save_inspection_item($1, $2, '', $3)", [itemId, condition, photos ?? [photo(actor)]]);
const deposits = (leaseId: string) =>
  db.sql.query<{ type: string; amount: number; reason: string }>("select type, amount_centavos::int as amount, reason from rentals.deposit_transactions where lease_id = $1 order by created_at, type, amount_centavos", [leaseId]);
const held = async (leaseId: string) => (await one<{ held: number }>("select rentals.deposit_held($1)::int as held", [leaseId])).held;

/** An active lease on a unit with one asset; returns ids. */
async function leaseWithAsset() {
  const tenant = await kit.person();
  const unit = await kit.unitForRent();
  const [asset] = await call(cast.staff, "insert into rentals.assets (unit_id, name) values ($1, 'Test aircon (sample)') returning id", [unit]);
  const made = await kit.draftLease(tenant, unit);
  await kit.setTerms(made.leaseId, "2027-01-16", "2027-04-15");
  await call(cast.staff, "select rentals.activate_lease($1)", [made.leaseId]);
  return { ...made, unit, tenant, assetId: asset.id };
}

describe("pure helpers", () => {
  it("an item got worse when its move-out condition is below its move-in condition", () => {
    expect(gotWorse("good", "fair")).toBe(true);
    expect(gotWorse("fair", "fair")).toBe(false);
    expect(gotWorse("damaged", "good")).toBe(false);
    expect(gotWorse(null, "missing")).toBe(true);
    expect(gotWorse("good", null)).toBe(false);
  });
  it("what is held is received less deductions and refunds", () => {
    expect(depositHeld([{ type: "received", amount_centavos: 2000 }, { type: "received", amount_centavos: -500 }, { type: "deduction", amount_centavos: 300 }, { type: "refund", amount_centavos: 200 }])).toBe(1000);
  });
  it("the checklist areas setting starts empty: the owner decides them", () => {
    expect(SETTINGS.checklist_areas.default).toBe("");
  });
});

describe("rule 14: activating a lease creates a draft move-in checklist", () => {
  it("in the same transaction, with every area from settings and every asset of the place", async () => {
    const { leaseId, unit, assetId } = await leaseWithAsset();
    const id = await inspectionOf(leaseId, "move_in");
    expect(await one("select kind, status, unit_id, property_id from rentals.inspections where id = $1", [id])).toEqual({ kind: "move_in", status: "draft", unit_id: unit, property_id: property });
    // "walls" is listed twice in the setting and appears once.
    expect((await itemsOf(id)).map((item) => [item.label, item.asset_id])).toEqual([["Walls", null], ["Floor", null], ["Test aircon (sample)", assetId]]);
    // A draft lease has none.
    const draft = await kit.draftLease(await kit.person(), await kit.unitForRent());
    expect(await inspectionOf(draft.leaseId, "move_in")).toBeUndefined();
  });

  it("with no areas in settings and no assets, the checklist still has one line", async () => {
    await db.sql.query(`update rentals.settings set value = '""'::jsonb where key = 'checklist_areas'`);
    const { leaseId } = await kit.activeLease();
    await db.sql.query(`update rentals.settings set value = '"Walls\\nFloor"'::jsonb where key = 'checklist_areas'`);
    expect((await itemsOf(await inspectionOf(leaseId, "move_in"))).map((item) => item.label)).toEqual(["General condition"]);
  });
});

describe("rule 20: the move-in checklist", () => {
  it("each line needs a condition and at least one photo before it can be completed", async () => {
    const { leaseId } = await leaseWithAsset();
    const id = await inspectionOf(leaseId, "move_in");
    const [walls, floor, aircon] = await itemsOf(id);
    await expect(call(cast.caretaker, "select rentals.complete_inspection($1)", [id])).rejects.toThrow(/3 of the lines still need a condition and at least one photo/);
    await save(cast.caretaker, walls.id, "good");
    await save(cast.caretaker, floor.id, "fair", []);
    await save(cast.caretaker, aircon.id, null);
    await expect(call(cast.caretaker, "select rentals.complete_inspection($1)", [id])).rejects.toThrow(/2 of the lines/);
    await save(cast.caretaker, floor.id, "fair");
    await save(cast.caretaker, aircon.id, "fair");
    await call(cast.caretaker, "select rentals.complete_inspection($1)", [id]);
    expect(await one("select status, done_by, completed_at is not null as stamped from rentals.inspections where id = $1", [id])).toEqual({ status: "completed", done_by: cast.caretaker.id, stamped: true });
  });

  it("a photo must be in the private bucket, in the folder of the person adding it; photos already there may stay", async () => {
    const { leaseId } = await kit.activeLease();
    const [line] = await itemsOf(await inspectionOf(leaseId, "move_in"));
    const first = photo(cast.caretaker);
    await save(cast.caretaker, line.id, "good", [first]);
    await expect(save(cast.staff, line.id, "good", [photo(cast.caretaker)])).rejects.toThrow(/could not be attached/);
    await expect(save(cast.staff, line.id, "good", ["https://example.test/a.jpg"])).rejects.toThrow(/could not be attached/);
    await expect(save(cast.staff, line.id, "good", [`${cast.staff.id}/checklists/${randomUUID()}.pdf`])).rejects.toThrow(/could not be attached/);
    await expect(save(cast.staff, line.id, "good", Array.from({ length: 11 }, () => photo(cast.staff)))).rejects.toThrow(/up to 10 photos/);
    await expect(save(cast.staff, line.id, "broken")).rejects.toThrow(/Good, Fair, Damaged or Missing/);
    // Staff keep the caretaker's photo and add their own.
    const second = photo(cast.staff);
    await save(cast.staff, line.id, "good", [first, second]);
    expect((await itemsOf(await inspectionOf(leaseId, "move_in")))[0].photos).toEqual([first, second]);
  });

  it("lines can be added, and only a line added by hand can be removed", async () => {
    const { leaseId } = await leaseWithAsset();
    const id = await inspectionOf(leaseId, "move_in");
    const [{ id: added }] = await call(cast.caretaker, "select rentals.add_inspection_item($1, 'Bathroom') as id", [id]);
    await expect(call(cast.caretaker, "select rentals.add_inspection_item($1, '  ')", [id])).rejects.toThrow(/Name the area or item/);
    const aircon = (await itemsOf(id)).find((item) => item.asset_id !== null) as Item;
    await expect(call(cast.caretaker, "select rentals.remove_inspection_item($1)", [aircon.id])).rejects.toThrow(/stays on the checklist/);
    await call(cast.caretaker, "select rentals.remove_inspection_item($1)", [added]);
    expect((await itemsOf(id)).map((item) => item.label)).not.toContain("Bathroom");
  });

  it("a completed checklist cannot be edited, by anyone or by any route", async () => {
    const { leaseId } = await kit.activeLease();
    const id = await kit.completeChecklist(leaseId, "move_in", { by: cast.caretaker });
    const [line] = await itemsOf(id);
    for (const actor of [cast.caretaker, cast.staff, cast.admin]) {
      await expect(save(actor, line.id, "damaged")).rejects.toThrow(/completed checklist cannot be edited/);
      await expect(call(actor, "select rentals.add_inspection_item($1, 'More')", [id])).rejects.toThrow(/completed checklist cannot be edited/);
      await expect(call(actor, "select rentals.complete_inspection($1)", [id])).rejects.toThrow(/completed checklist cannot be edited/);
    }
    await expect(db.sql.query("update rentals.inspection_items set condition = 'missing' where id = $1", [line.id])).rejects.toThrow(/changed only on its own screen/);
    await expect(db.sql.query("delete from rentals.inspections where id = $1", [id])).rejects.toThrow();
  });

  it("rules 25 and 26: completing sets the condition of the assets and is written to the audit log", async () => {
    const { leaseId, assetId } = await leaseWithAsset();
    const id = await inspectionOf(leaseId, "move_in");
    for (const item of await itemsOf(id)) await save(cast.staff, item.id, item.asset_id ? "fair" : "good");
    await call(cast.staff, "select rentals.complete_inspection($1)", [id]);
    expect((await one<{ condition: string }>("select condition from rentals.assets where id = $1", [assetId])).condition).toBe("fair");
    expect(await one("select old_condition, new_condition, source, source_id from rentals.asset_condition_log where asset_id = $1 and source = 'inspection'", [assetId])).toEqual({
      old_condition: "good", new_condition: "fair", source: "inspection", source_id: id,
    });
    expect(await db.sql.query("select 1 from rentals.audit_log where action = 'inspection.completed' and record_id = $1 and actor_id = $2", [id, cast.staff.id])).toHaveLength(1);
  });

  it("the tenant acknowledges a completed checklist, once; nobody else can", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const id = await inspectionOf(leaseId, "move_in");
    await expect(call(tenant, "select rentals.acknowledge_inspection($1)", [id])).rejects.toThrow(/could not be found/);
    await kit.completeChecklist(leaseId, "move_in");
    for (const actor of [cast.tenant, cast.caretaker, cast.staff, cast.admin]) {
      await expect(call(actor, "select rentals.acknowledge_inspection($1)", [id])).rejects.toThrow(/could not be found/);
    }
    await call(tenant, "select rentals.acknowledge_inspection($1)", [id]);
    const first = await one<{ at: string; by: string }>("select tenant_acknowledged_at::text as at, tenant_acknowledged_by as by from rentals.inspections where id = $1", [id]);
    expect(first.by).toBe(tenant.id);
    await call(tenant, "select rentals.acknowledge_inspection($1)", [id]);
    expect((await one<{ at: string }>("select tenant_acknowledged_at::text as at from rentals.inspections where id = $1", [id])).at).toBe(first.at);
  });
});

describe("rule 49: check-in opens the move-in checklist", () => {
  it("check-in answers with the checklist of the lease, and the lookup shows it afterwards", async () => {
    const tenant = await kit.person();
    const unit = await kit.unitForRent();
    const applicationId = await kit.applyFor(tenant, unit);
    await call(cast.staff, "select rentals.approve_application($1, '')", [applicationId]);
    const [{ id: reservationId }] = await call(cast.staff, "select rentals.place_hold($1, null, '') as id", [applicationId]);
    const lease = await one<{ id: string }>("select id from rentals.leases where application_id = $1", [applicationId]);
    await kit.setTerms(lease.id, "2027-01-16", "2027-04-15");
    await call(cast.staff, "select rentals.activate_lease($1)", [lease.id]);
    const { booking_code: code } = await one<{ booking_code: string }>("select booking_code from rentals.reservations where id = $1", [reservationId]);
    // Deposit, advance and the first rent are due at move-in: 2,000,000 + 1,000,000 + 516,129.
    await kit.pay(lease.id, 3_516_129);
    const [{ out }] = await call<{ out: { inspection_id: string } }>(cast.caretaker, "select rentals.check_in($1) as out", [code]);
    expect(out.inspection_id).toBe(await inspectionOf(lease.id, "move_in"));
    const [{ found }] = await call<{ found: { inspection_id: string; checked_in_at: string | null } }>(cast.caretaker, "select rentals.check_in_lookup($1) as found", [code]);
    expect(found.inspection_id).toBe(out.inspection_id);
    expect(found.checked_in_at).not.toBeNull();
  });
});

describe("rule 21: the move-out checklist", () => {
  it("starts as a copy of the move-in checklist, each line showing its move-in condition", async () => {
    const { leaseId, assetId } = await leaseWithAsset();
    const moveIn = await inspectionOf(leaseId, "move_in");
    for (const item of await itemsOf(moveIn)) await save(cast.staff, item.id, item.label === "Floor" ? "fair" : "good");
    await call(cast.staff, "select rentals.complete_inspection($1)", [moveIn]);
    // An asset added during the stay joins the list, with no move-in condition.
    const [late] = await call(cast.staff, "insert into rentals.assets (unit_id, name) values ((select unit_id from rentals.leases where id = $1), 'Test fan (sample)') returning id", [leaseId]);

    const [{ id }] = await call(cast.caretaker, "select rentals.start_move_out($1) as id", [leaseId]);
    expect((await itemsOf(id)).map((item) => [item.label, item.move_in_condition, item.condition, item.asset_id])).toEqual([
      ["Walls", "good", null, null],
      ["Floor", "fair", null, null],
      ["Test aircon (sample)", "good", null, assetId],
      ["Test fan (sample)", null, null, late.id],
    ]);
    // Starting it again gives the same checklist.
    const [{ id: again }] = await call(cast.staff, "select rentals.start_move_out($1) as id", [leaseId]);
    expect(again).toBe(id);
    // A copied line stays.
    await expect(call(cast.staff, "select rentals.remove_inspection_item($1)", [(await itemsOf(id))[0].id])).rejects.toThrow(/stays on the checklist/);
  });

  it("only an item that got worse carries a damage amount, and only office staff set it", async () => {
    const { leaseId } = await leaseWithAsset();
    await kit.completeChecklist(leaseId, "move_in", { condition: "fair" });
    const [{ id }] = await call(cast.caretaker, "select rentals.start_move_out($1) as id", [leaseId]);
    const [walls, floor] = await itemsOf(id);
    await expect(call(cast.staff, "select rentals.set_item_damage($1, 50000)", [walls.id])).rejects.toThrow(/worse than at move-in/);
    await save(cast.caretaker, walls.id, "fair");
    await expect(call(cast.staff, "select rentals.set_item_damage($1, 50000)", [walls.id])).rejects.toThrow(/worse than at move-in/);
    await save(cast.caretaker, floor.id, "damaged");
    for (const actor of [cast.caretaker, cast.tenant, cast.employee]) {
      await expect(call(actor, "select rentals.set_item_damage($1, 50000)", [floor.id])).rejects.toThrow(/Only office staff/);
    }
    await expect(call(cast.staff, "select rentals.set_item_damage($1, -1)", [floor.id])).rejects.toThrow(/damage amount/);
    await call(cast.staff, "select rentals.set_item_damage($1, 50000)", [floor.id]);
    expect((await itemsOf(id))[1].damage).toBe(50_000);
    // Putting the condition back to what it was at move-in clears the amount.
    await save(cast.caretaker, floor.id, "fair");
    expect((await itemsOf(id))[1].damage).toBe(0);
    // A move-in checklist never carries one.
    const other = await kit.activeLease();
    const [line] = await itemsOf(await inspectionOf(other.leaseId, "move_in"));
    await save(cast.staff, line.id, "damaged");
    await expect(call(cast.staff, "select rentals.set_item_damage($1, 100)", [line.id])).rejects.toThrow(/belongs to a move-out checklist/);
  });

  it("a caretaker fills it in but only office staff complete it; it is started on an active lease only", async () => {
    const { leaseId } = await kit.activeLease();
    const [{ id }] = await call(cast.caretaker, "select rentals.start_move_out($1) as id", [leaseId]);
    for (const item of await itemsOf(id)) await save(cast.caretaker, item.id, "good");
    await expect(call(cast.caretaker, "select rentals.complete_inspection($1)", [id])).rejects.toThrow(/Only office staff can complete a move-out checklist/);
    await call(cast.staff, "select rentals.complete_inspection($1)", [id]);
    const draft = await kit.draftLease(await kit.person(), await kit.unitForRent());
    await expect(call(cast.staff, "select rentals.start_move_out($1)", [draft.leaseId])).rejects.toThrow(/started on an active lease/);
    for (const actor of [otherCaretaker, cast.tenant, cast.employee]) {
      await expect(call(actor, "select rentals.start_move_out($1)", [leaseId])).rejects.toThrow(/could not be found/);
      await expect(call(actor, "select rentals.open_move_in($1)", [leaseId])).rejects.toThrow(/could not be found/);
    }
  });
});

describe("rule 41: the deposit received", () => {
  it("money applied to the deposit charge is one deposit row and one ledger line that moves no cash", async () => {
    const { leaseId } = await kit.activeLease();
    expect(await held(leaseId)).toBe(0);
    // Everything due at move-in: rent 516,129 + advance 1,000,000 + deposit 2,000,000.
    const paymentId = await kit.pay(leaseId, 3_516_129);
    expect(await deposits(leaseId)).toEqual([{ type: "received", amount: 2_000_000, reason: "Security deposit received" }]);
    expect(await held(leaseId)).toBe(2_000_000);
    expect(await one("select amount_centavos::int as amount, direction, payment_id, deposit_transaction_id is not null as linked from rentals.ledger_entries where lease_id = $1 and type = 'deposit_received'", [leaseId])).toEqual({
      amount: 2_000_000, direction: "none", payment_id: paymentId, linked: true,
    });
  });

  it("a refund that takes money back off the deposit charge lowers what is held", async () => {
    const { leaseId } = await kit.activeLease(undefined, "2027-01-16", "2027-04-15", { advance: 0 });
    const deposit = (await kit.charges(leaseId)).find((charge) => charge.type === "deposit") as { id: string };
    const paymentId = await kit.pay(leaseId, 2_000_000, { first: [deposit.id] });
    expect(await held(leaseId)).toBe(2_000_000);
    await call(cast.admin, "select rentals.request_refund($1, 2000000, 'Paid twice', 'offline', 'CASH-9')", [paymentId]);
    expect(await held(leaseId)).toBe(0);
    expect((await deposits(leaseId)).map((row) => [row.type, row.amount])).toEqual([["received", 2_000_000], ["received", -2_000_000]]);
  });

  it("the deposit record is append-only", async () => {
    const { leaseId } = await kit.activeLease();
    await kit.pay(leaseId, 3_516_129);
    await expect(db.sql.query("update rentals.deposit_transactions set amount_centavos = 1 where lease_id = $1", [leaseId])).rejects.toThrow();
    await expect(db.sql.query("delete from rentals.deposit_transactions where lease_id = $1", [leaseId])).rejects.toThrow();
  });
});

describe("rule 22: completing the move-out checklist settles the deposit (worked by hand)", () => {
  /** Lease from 60 days ago to yesterday, rent ₱10,000 due on the 5th, deposit ₱20,000, no advance; deposit paid in full. */
  async function finishedLease(paid = 2_000_000) {
    const tenant = await kit.person();
    const unit = await kit.unitForRent();
    await call(cast.staff, "insert into rentals.assets (unit_id, name) values ($1, 'Test aircon (sample)')", [unit]);
    const { leaseId } = await kit.draftLease(tenant, unit);
    await call(cast.staff, "select rentals.save_lease_terms($1, current_date - 60, current_date - 1, $2, 5, 2000000, 0)", [leaseId, 1_000_000]);
    await call(cast.staff, "select rentals.activate_lease($1)", [leaseId]);
    const deposit = (await kit.charges(leaseId)).find((charge) => charge.type === "deposit") as { id: string };
    if (paid > 0) await kit.pay(leaseId, paid, { first: [deposit.id] });
    await kit.completeChecklist(leaseId, "move_in");
    return { leaseId, unit, tenant, depositChargeId: deposit.id };
  }

  /** Fills in the move-out checklist: `damaged` maps a label to a damage amount. */
  async function moveOut(leaseId: string, damaged: Record<string, number> = {}) {
    const [{ id }] = await call(cast.caretaker, "select rentals.start_move_out($1) as id", [leaseId]);
    for (const item of await itemsOf(id)) {
      await save(cast.caretaker, item.id, damaged[item.label] ? "damaged" : "good");
      if (damaged[item.label]) await call(cast.staff, "select rentals.set_item_damage($1, $2)", [item.id, damaged[item.label]]);
    }
    const [{ summary }] = await call<{ summary: Record<string, unknown> }>(cast.staff, "select rentals.complete_inspection($1) as summary", [id]);
    return { id, summary };
  }

  it("no damage and nothing unpaid: all of the deposit is left to refund", async () => {
    const { leaseId } = await finishedLease();
    // Pay all the rent, so nothing is owed.
    await kit.pay(leaseId, (await one<{ owed: number }>("select rentals.lease_outstanding($1)::int as owed", [leaseId])).owed);
    const { summary } = await moveOut(leaseId);
    expect(summary).toMatchObject({ deposit_before_centavos: 2_000_000, damage_total_centavos: 0, damage_charge_centavos: 0, charges_deducted_centavos: 0, to_refund_centavos: 2_000_000 });
    expect(await held(leaseId)).toBe(2_000_000);
    expect((await deposits(leaseId)).map((row) => row.type)).toEqual(["received"]);
  });

  it("each damage amount is one deduction; unpaid charges are deducted next; the rest is to refund", async () => {
    const { leaseId, depositChargeId } = await finishedLease();
    const owed = (await one<{ owed: number }>("select rentals.lease_outstanding($1)::int as owed", [leaseId])).owed;
    // Leave exactly ₱3,000.00 of rent unpaid.
    await kit.pay(leaseId, owed - 300_000);
    const unpaid = (await kit.charges(leaseId, "status in ('unpaid', 'partial')")).map((charge) => charge.id);
    expect(unpaid).not.toContain(depositChargeId);

    const { id, summary } = await moveOut(leaseId, { Walls: 150_000, "Test aircon (sample)": 250_000 });
    // 2,000,000 − 150,000 − 250,000 = 1,600,000; less the unpaid 300,000 = 1,300,000 to refund.
    expect(summary).toMatchObject({
      deposit_before_centavos: 2_000_000, damage_total_centavos: 400_000, damage_charge_centavos: 0, damage_charge_id: null,
      charges_deducted_centavos: 300_000, to_refund_centavos: 1_300_000,
    });
    expect((summary.damages as unknown[]).length).toBe(2);
    expect(await held(leaseId)).toBe(1_300_000);
    const rows = await deposits(leaseId);
    expect(rows.filter((row) => row.type === "deduction").map((row) => [row.amount, row.reason.split(":")[0]]).sort()).toEqual([[150_000, "Damage"], [250_000, "Damage"], [300_000, "Unpaid charge"]].sort());
    // Each damage deduction names its line.
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.deposit_transactions where lease_id = $1 and inspection_item_id is not null", [leaseId])).n).toBe(2);

    // The unpaid charges are now paid, by a payment of method `deposit` with a receipt, and nothing is owed.
    expect((await one<{ owed: number }>("select rentals.lease_outstanding($1)::int as owed", [leaseId])).owed).toBe(0);
    const payment = await one<{ id: string; amount: number; applied: number; status: string }>("select id, amount_centavos::int as amount, applied_centavos::int as applied, status from rentals.payments where lease_id = $1 and method = 'deposit'", [leaseId]);
    expect(payment).toMatchObject({ amount: 300_000, applied: 300_000, status: "confirmed" });
    expect(await db.sql.query("select 1 from rentals.receipts where payment_id = $1 and method = 'deposit'", [payment.id])).toHaveLength(1);

    // Rule 41: one ledger line per deduction, none of them moving cash; no "payment in" for money that was already here.
    const ledger = await db.sql.query<{ type: string; amount: number; direction: string }>("select type, amount_centavos::int as amount, direction from rentals.ledger_entries where lease_id = $1 and type = 'deposit_deduction' order by amount_centavos", [leaseId]);
    expect(ledger).toEqual([
      { type: "deposit_deduction", amount: 150_000, direction: "none" },
      { type: "deposit_deduction", amount: 250_000, direction: "none" },
      { type: "deposit_deduction", amount: 300_000, direction: "none" },
    ]);
    expect(await db.sql.query("select 1 from rentals.ledger_entries where payment_id = $1 and type = 'payment'", [payment.id])).toHaveLength(0);
    // Rule 26
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.audit_log where action = 'deposit.deducted' and (after ->> 'lease_id') = $1", [leaseId])).n).toBe(3);
    expect(await one("select summary ->> 'to_refund_centavos' as left from rentals.inspections where id = $1", [id])).toEqual({ left: "1300000" });
    // Rule 25: the damaged aircon is now damaged in the inventory.
    expect((await one<{ condition: string }>("select a.condition from rentals.assets a join rentals.leases l on l.unit_id = a.unit_id where l.id = $1", [leaseId])).condition).toBe("damaged");

    // A payment out of the deposit is not refunded like money received.
    await expect(call(cast.admin, "select rentals.request_refund($1, 100, 'Test reason', 'offline', '')", [payment.id])).rejects.toThrow(/came out of the security deposit/);
  });

  it("damage beyond the deposit becomes one damage charge, and unpaid charges stay owed", async () => {
    const { leaseId } = await finishedLease();
    const owedBefore = (await one<{ owed: number }>("select rentals.lease_outstanding($1)::int as owed", [leaseId])).owed;
    const { id, summary } = await moveOut(leaseId, { Walls: 1_500_000, Floor: 900_000 });
    // 2,000,000 held: Walls takes 1,500,000, Floor takes the last 500,000 of its 900,000; 400,000 is charged.
    expect(summary).toMatchObject({ damage_total_centavos: 2_400_000, damage_charge_centavos: 400_000, charges_deducted_centavos: 0, to_refund_centavos: 0 });
    expect(summary.damages).toEqual([
      { label: "Walls", amount_centavos: 1_500_000, deducted_centavos: 1_500_000 },
      { label: "Floor", amount_centavos: 900_000, deducted_centavos: 500_000 },
    ]);
    expect(await held(leaseId)).toBe(0);
    const damage = await db.sql.query("select amount_centavos::int as amount, status, source_table, source_id from rentals.charges where lease_id = $1 and type = 'damage'", [leaseId]);
    expect(damage).toEqual([{ amount: 400_000, status: "unpaid", source_table: "inspections", source_id: id }]);
    expect((await one<{ owed: number }>("select rentals.lease_outstanding($1)::int as owed", [leaseId])).owed).toBe(owedBefore + 400_000);
    expect(await db.sql.query("select 1 from rentals.payments where lease_id = $1 and method = 'deposit'", [leaseId])).toHaveLength(0);
  });

  it("an unpaid part of the deposit charge itself is not paid out of the deposit", async () => {
    const { leaseId, depositChargeId } = await finishedLease(500_000);
    const owed = (await one<{ owed: number }>("select rentals.lease_outstanding($1)::int as owed", [leaseId])).owed;
    const { summary } = await moveOut(leaseId);
    // 500,000 held; the rent owed (owed − 1,500,000 of deposit) is more than that, so all 500,000 goes to rent.
    expect(summary).toMatchObject({ deposit_before_centavos: 500_000, charges_deducted_centavos: 500_000, to_refund_centavos: 0 });
    expect(await one("select paid_centavos::int as paid from rentals.charges where id = $1", [depositChargeId])).toEqual({ paid: 500_000 });
    expect((await one<{ owed: number }>("select rentals.lease_outstanding($1)::int as owed", [leaseId])).owed).toBe(owed - 500_000);
  });

  it("the refund of what remains: after move-out, by office staff, never more than is held, and on the ledger as money out", async () => {
    const { leaseId, tenant } = await finishedLease();
    await kit.pay(leaseId, (await one<{ owed: number }>("select rentals.lease_outstanding($1)::int as owed", [leaseId])).owed);
    await expect(call(cast.staff, "select rentals.refund_deposit($1, 100000, 'cash', '', '')", [leaseId])).rejects.toThrow(/after the move-out checklist is completed/);
    await moveOut(leaseId, { Walls: 100_000 });
    // 2,000,000 − 100,000 = 1,900,000 held.
    for (const actor of [tenant, cast.caretaker, cast.employee]) {
      await expect(call(actor, "select rentals.refund_deposit($1, 100000, 'cash', '', '')", [leaseId])).rejects.toThrow(/Only office staff/);
    }
    await expect(call(cast.admin, "select rentals.refund_deposit($1, 1900001, 'cash', '', '')", [leaseId])).rejects.toThrow(/more than what is held of this deposit \(₱19,000\.00\)/);
    await expect(call(cast.admin, "select rentals.refund_deposit($1, 100, 'gateway', '', '')", [leaseId])).rejects.toThrow(/cash, bank transfer or e-wallet/);
    await expect(call(cast.admin, "select rentals.refund_deposit($1, 0, 'cash', '', '')", [leaseId])).rejects.toThrow(/amount handed back/);
    // Staff are held to the staff refund limit (₱5,000.00); an admin is not.
    await expect(call(cast.staff, "select rentals.refund_deposit($1, 500001, 'cash', '', '')", [leaseId])).rejects.toThrow(/Staff may refund up to ₱5,000\.00/);
    const [{ id: first }] = await call(cast.staff, "select rentals.refund_deposit($1, 500000, 'bank', 'REF-7', 'First part') as id", [leaseId]);
    await expect(call(cast.staff, "select rentals.refund_deposit($1, 1, 'cash', '', '')", [leaseId])).rejects.toThrow(/Staff may refund up to/);
    await call(cast.admin, "select rentals.refund_deposit($1, 1400000, 'cash', '', '')", [leaseId]);
    expect(await held(leaseId)).toBe(0);
    expect(await one("select type, amount_centavos::int as amount, method, reference from rentals.deposit_transactions where id = $1", [first])).toEqual({ type: "refund", amount: 500_000, method: "bank", reference: "REF-7" });
    expect(await db.sql.query("select amount_centavos::int as amount, direction from rentals.ledger_entries where lease_id = $1 and type = 'deposit_refund' order by amount_centavos", [leaseId])).toEqual([
      { amount: 500_000, direction: "out" },
      { amount: 1_400_000, direction: "out" },
    ]);
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.audit_log where action = 'deposit.refunded' and (after ->> 'lease_id') = $1", [leaseId])).n).toBe(2);
    await expect(call(cast.admin, "select rentals.refund_deposit($1, 1, 'cash', '', '')", [leaseId])).rejects.toThrow(/more than what is held/);
  });

  it("rule 19: the lease is ended only after the move-out checklist is completed; the unit is then available", async () => {
    const { leaseId, unit } = await finishedLease();
    await kit.pay(leaseId, (await one<{ owed: number }>("select rentals.lease_outstanding($1)::int as owed", [leaseId])).owed);
    await expect(call(cast.staff, "select rentals.end_lease($1, '')", [leaseId])).rejects.toThrow(/after its move-out checklist is completed/);
    await moveOut(leaseId, { Walls: 100_000 });
    await call(cast.staff, "select rentals.end_lease($1, 'Moved out')", [leaseId]);
    expect(await one("select status from rentals.leases where id = $1", [leaseId])).toEqual({ status: "ended" });
    expect(await one("select status from rentals.units where id = $1", [unit])).toEqual({ status: "available" });
    // The deposit can still be refunded after the lease has ended.
    await call(cast.admin, "select rentals.refund_deposit($1, 100, 'cash', '', '')", [leaseId]);
  });
});

describe("RLS: inspections and inspection_items, per role", () => {
  let leaseId: string;
  let tenant: { id: string };
  let id: string;
  beforeAll(async () => {
    ({ leaseId, tenant } = await kit.activeLease());
    id = await inspectionOf(leaseId, "move_in");
  });
  const sees = async (actor: Actor) => [
    (await call(actor, "select 1 from rentals.inspections where id = $1", [id])).length,
    (await call(actor, "select 1 from rentals.inspection_items where inspection_id = $1", [id])).length > 0 ? 1 : 0,
  ];

  it("staff, admin and the property's caretaker read a draft; the tenant does not until it is completed", async () => {
    for (const actor of [cast.staff, cast.admin, cast.caretaker]) expect(await sees(actor)).toEqual([1, 1]);
    for (const actor of [tenant, cast.tenant, cast.employee, otherCaretaker]) expect(await sees(actor)).toEqual([0, 0]);
    await kit.completeChecklist(leaseId, "move_in");
    expect(await sees(tenant)).toEqual([1, 1]);
    // Another tenant, an employee and a caretaker of another property still see nothing.
    for (const actor of [cast.tenant, cast.employee, otherCaretaker]) expect(await sees(actor)).toEqual([0, 0]);
  });

  it("nobody writes either table directly, and a visitor reads nothing", async () => {
    for (const actor of [cast.admin, cast.staff, cast.caretaker, tenant]) {
      await expect(call(actor, "update rentals.inspections set status = 'draft' where id = $1", [id])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "insert into rentals.inspection_items (inspection_id, label) values ($1, 'x')", [id])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.inspection_items set condition = 'good' where inspection_id = $1", [id])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.inspection_items where inspection_id = $1", [id])).rejects.toThrow(/permission denied/);
    }
    await expect(call("anon", "select 1 from rentals.inspections")).rejects.toThrow(/permission denied/);
    await expect(call("anon", "select 1 from rentals.inspection_items")).rejects.toThrow(/permission denied/);
  });

  it("people outside the property cannot work on a checklist", async () => {
    const other = await kit.activeLease();
    const otherId = await inspectionOf(other.leaseId, "move_in");
    const [line] = await itemsOf(otherId);
    for (const actor of [otherCaretaker, cast.tenant, cast.employee, other.tenant]) {
      await expect(save(actor, line.id, "good")).rejects.toThrow(/could not be found/);
      await expect(call(actor, "select rentals.add_inspection_item($1, 'x')", [otherId])).rejects.toThrow(/could not be found/);
      await expect(call(actor, "select rentals.complete_inspection($1)", [otherId])).rejects.toThrow(/could not be found/);
    }
    await expect(call("anon", "select rentals.complete_inspection($1)", [otherId])).rejects.toThrow(/permission denied/);
  });
});

describe("RLS: deposit_transactions, per role", () => {
  let leaseId: string;
  let tenant: { id: string };
  beforeAll(async () => {
    ({ leaseId, tenant } = await kit.activeLease());
    await kit.pay(leaseId, 3_516_129);
  });
  const sees = async (actor: Actor) => (await call(actor, "select 1 from rentals.deposit_transactions where lease_id = $1", [leaseId])).length;

  it("office staff and the lease's own tenant read it; a caretaker, an employee and another tenant do not", async () => {
    for (const actor of [cast.staff, cast.admin, tenant]) expect(await sees(actor)).toBe(1);
    for (const actor of [cast.caretaker, otherCaretaker, cast.employee, cast.tenant]) expect(await sees(actor)).toBe(0);
    await expect(call("anon", "select 1 from rentals.deposit_transactions")).rejects.toThrow(/permission denied/);
  });

  it("nobody writes it directly", async () => {
    for (const actor of [cast.admin, cast.staff, tenant]) {
      await expect(call(actor, "insert into rentals.deposit_transactions (lease_id, type, amount_centavos) values ($1, 'received', 100)", [leaseId])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "select rentals.deposit_write($1, 'received', 100, 'x')", [leaseId])).rejects.toThrow(/permission denied/);
    }
  });
});

describe("rule 27: opening a checklist photo (supabase/owner-sql/private_file_links.sql)", () => {
  it("the property's caretaker opens it; the tenant opens it once the checklist is completed", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const id = await inspectionOf(leaseId, "move_in");
    const [line] = await itemsOf(id);
    const path = photo(cast.staff);
    await save(cast.staff, line.id, "good", [path]);
    await db.sql.query("insert into storage.objects (bucket_id, name) values ('rentals-private', $1)", [path]);
    await db.pg.exec(readFileSync(fileURLToPath(new URL("../../supabase/owner-sql/private_file_links.sql", import.meta.url)), "utf8"));
    const visible = async (actor: Actor) => (await call(actor, "select 1 from storage.objects where name = $1", [path])).length;
    expect(await visible(cast.caretaker)).toBe(1);
    expect(await visible(tenant)).toBe(0);
    expect(await visible(otherCaretaker)).toBe(0);
    for (const item of (await itemsOf(id)).slice(1)) await save(cast.staff, item.id, "good");
    await call(cast.staff, "select rentals.complete_inspection($1)", [id]);
    expect(await visible(tenant)).toBe(1);
    expect(await visible(cast.tenant)).toBe(0);
    expect(await visible(cast.employee)).toBe(0);
  });
});
