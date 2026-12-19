import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SETTINGS } from "@/lib/settings";
import { keyStates } from "@/lib/assets/constants";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { makeBed, makeProperty, makeUnit } from "../helpers/inventory";
import { leasing } from "../helpers/leasing";

/** Build step 14: assets, keys and meters (rules 23 to 27). Everything here is made up for the test. */

let db: TestDb;
let cast: Cast;
let property: string;
let otherProperty: string;
let otherCaretaker: { id: string };
let money: ReturnType<typeof leasing>;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  property = await makeProperty(db, "Test Property A");
  otherProperty = await makeProperty(db, "Test Property B");
  otherCaretaker = { id: await db.createUser("caretaker.b@example.test", { role: "caretaker" }) };
  await db.as(cast.admin, (run) =>
    run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2), ($3, $4)", [property, cast.caretaker.id, otherProperty, otherCaretaker.id]),
  );
  money = leasing(db, cast, property);
});
afterAll(() => db.close());

const call = <T = Record<string, string>>(actor: Actor, text: string, params: unknown[] = []) => db.as(actor, (run) => run<T>(text, params));
const key = (actor: Actor, unit: string, label: string, action: string, options: { toWhom?: string; tenant?: boolean; bed?: string } = {}) =>
  call(actor, "select rentals.record_key($1, $2, $3, $4, $5, $6, '') as id", [options.bed ? null : unit, options.bed ?? null, label, action, options.toWhom ?? "", options.tenant ?? false]);
const read = (actor: Actor, unit: string, type: string, reading: number, options: { date?: string; photo?: string; newMeter?: boolean; note?: string } = {}) =>
  call(actor, "select rentals.record_meter_reading($1, $2, $3, $4, $5, $6, $7) as id", [unit, type, reading, options.date ?? null, options.photo ?? null, options.newMeter ?? false, options.note ?? ""]).then((rows) => rows[0].id);

describe("settings of step 14", () => {
  it("the rates start at 0 (not set) and a utility charge is due in 7 days", () => {
    expect(SETTINGS.electric_rate_centavos.default).toBe(0);
    expect(SETTINGS.water_rate_centavos.default).toBe(0);
    expect(SETTINGS.utility_due_days.default).toBe(7);
    expect(SETTINGS.electric_rate_centavos.isPublic).toBe(false);
  });
});

describe("rule 25: assets and their condition", () => {
  it("office staff add an asset; it starts in the condition log as created", async () => {
    const unit = await makeUnit(db, property);
    const [asset] = await call(cast.staff, "insert into rentals.assets (unit_id, name) values ($1, 'Test aircon (sample)') returning id, condition", [unit]);
    expect(asset.condition).toBe("good");
    const log = await db.sql.query("select old_condition, new_condition, source, property_id from rentals.asset_condition_log where asset_id = $1", [asset.id]);
    expect(log).toEqual([{ old_condition: null, new_condition: "good", source: "created", property_id: property }]);
  });

  it("nobody changes the condition by hand, not even an admin or the privileged role", async () => {
    const unit = await makeUnit(db, property);
    const [asset] = await call(cast.staff, "insert into rentals.assets (unit_id, name) values ($1, 'Test chair') returning id", [unit]);
    // The column is not granted to signed-in people at all.
    await expect(call(cast.admin, "update rentals.assets set condition = 'damaged' where id = $1", [asset.id])).rejects.toThrow(/permission denied/);
    await expect(call("app_rentals", "update rentals.assets set condition = 'damaged' where id = $1", [asset.id])).rejects.toThrow(/only through a checklist or a maintenance ticket/);
    await expect(call(cast.staff, "select rentals.asset_set_condition($1, 'damaged', 'ticket', gen_random_uuid(), '')", [asset.id])).rejects.toThrow(/permission denied/);
  });

  it("the rule door changes the condition and writes why", async () => {
    const unit = await makeUnit(db, property);
    const [asset] = await call(cast.staff, "insert into rentals.assets (unit_id, name) values ($1, 'Test table') returning id", [unit]);
    const source = randomUUID();
    const [changed] = await call<{ changed: boolean }>("app_rentals", "select rentals.asset_set_condition($1, 'damaged', 'ticket', $2, 'Leg broken') as changed", [asset.id, source]);
    expect(changed.changed).toBe(true);
    const [same] = await call<{ changed: boolean }>("app_rentals", "select rentals.asset_set_condition($1, 'damaged', 'ticket', $2, '') as changed", [asset.id, source]);
    expect(same.changed).toBe(false);
    await expect(call("app_rentals", "select rentals.asset_set_condition($1, 'good', 'manual', $2, '')", [asset.id, source])).rejects.toThrow(/only through a checklist/);
    const log = await db.sql.query("select old_condition, new_condition, source, source_id, note from rentals.asset_condition_log where asset_id = $1 order by created_at, source", [asset.id]);
    expect(log).toHaveLength(2);
    expect(log).toContainEqual({ old_condition: "good", new_condition: "damaged", source: "ticket", source_id: source, note: "Leg broken" });
  });

  it("the condition log is append-only, and an asset cannot be moved", async () => {
    const unit = await makeUnit(db, property);
    const other = await makeUnit(db, property);
    const [asset] = await call(cast.staff, "insert into rentals.assets (unit_id, name) values ($1, 'Test fan') returning id", [unit]);
    await expect(db.sql.query("update rentals.asset_condition_log set note = 'x' where asset_id = $1", [asset.id])).rejects.toThrow();
    await expect(db.sql.query("delete from rentals.asset_condition_log where asset_id = $1", [asset.id])).rejects.toThrow();
    await expect(db.sql.query("update rentals.assets set unit_id = $2 where id = $1", [asset.id, other])).rejects.toThrow(/cannot be moved/);
    await expect(db.sql.query("insert into rentals.assets (name) values ('Nowhere')")).rejects.toThrow(/assets_one_parent/);
  });

  it("deleting an asset is written to the audit log", async () => {
    const unit = await makeUnit(db, property);
    const [asset] = await call(cast.staff, "insert into rentals.assets (unit_id, name) values ($1, 'Test lamp') returning id", [unit]);
    await call(cast.staff, "delete from rentals.assets where id = $1", [asset.id]);
    expect(await db.sql.query("select 1 from rentals.audit_log where action = 'asset.deleted' and record_id = $1", [asset.id])).toHaveLength(1);
  });
});

describe("RLS: assets and asset_condition_log, per role", () => {
  let unit: string;
  let assetId: string;
  beforeAll(async () => {
    unit = await makeUnit(db, property);
    [{ id: assetId }] = await call(cast.admin, "insert into rentals.assets (unit_id, name) values ($1, 'Test wardrobe') returning id", [unit]);
  });
  const sees = async (actor: Actor, table: string, column: string) => (await call(actor, `select 1 from rentals.${table} where ${column} = $1`, [assetId])).length;

  for (const role of ["staff", "admin"] as const) {
    it(`${role}: reads, adds, edits and deletes`, async () => {
      expect(await sees(cast[role], "assets", "id")).toBe(1);
      expect(await sees(cast[role], "asset_condition_log", "asset_id")).toBe(1);
      const [row] = await call(cast[role], "insert into rentals.assets (unit_id, name) values ($1, 'Test stool') returning id", [unit]);
      expect(await call(cast[role], "update rentals.assets set notes = 'Checked', active = false where id = $1 returning id", [row.id])).toHaveLength(1);
      expect(await call(cast[role], "delete from rentals.assets where id = $1 returning id", [row.id])).toHaveLength(1);
    });
  }

  it("caretaker of the property: reads only; cannot add, edit or delete", async () => {
    expect(await sees(cast.caretaker, "assets", "id")).toBe(1);
    expect(await sees(cast.caretaker, "asset_condition_log", "asset_id")).toBe(1);
    await expect(call(cast.caretaker, "insert into rentals.assets (unit_id, name) values ($1, 'Mine')", [unit])).rejects.toThrow(/row-level security/);
    expect(await call(cast.caretaker, "update rentals.assets set notes = 'x' where id = $1 returning id", [assetId])).toHaveLength(0);
    expect(await call(cast.caretaker, "delete from rentals.assets where id = $1 returning id", [assetId])).toHaveLength(0);
  });

  it("caretaker of another property, tenant and employee: see nothing and change nothing", async () => {
    for (const actor of [otherCaretaker, cast.tenant, cast.employee]) {
      expect(await sees(actor, "assets", "id")).toBe(0);
      expect(await sees(actor, "asset_condition_log", "asset_id")).toBe(0);
      await expect(call(actor, "insert into rentals.assets (unit_id, name) values ($1, 'Mine')", [unit])).rejects.toThrow(/row-level security/);
      expect(await call(actor, "update rentals.assets set notes = 'x' where id = $1 returning id", [assetId])).toHaveLength(0);
      expect(await call(actor, "delete from rentals.assets where id = $1 returning id", [assetId])).toHaveLength(0);
    }
  });

  it("a visitor has no access; nobody writes the condition log directly", async () => {
    await expect(call("anon", "select 1 from rentals.assets")).rejects.toThrow(/permission denied/);
    await expect(call("anon", "select 1 from rentals.asset_condition_log")).rejects.toThrow(/permission denied/);
    await expect(call(cast.admin, "insert into rentals.asset_condition_log (asset_id, property_id, new_condition, source) values ($1, $2, 'good', 'created')", [assetId, property])).rejects.toThrow(/permission denied/);
  });
});

describe("rule 23: the key log", () => {
  it("each key handed out, returned, lost and replaced is one row, in order", async () => {
    const unit = await makeUnit(db, property);
    await key(cast.caretaker, unit, "Front door 1", "issued", { toWhom: "Test Plumber" });
    await expect(key(cast.staff, unit, "front door 1", "issued", { toWhom: "Someone" })).rejects.toThrow(/already out/);
    await key(cast.caretaker, unit, "Front door 1", "returned");
    await expect(key(cast.staff, unit, "Front door 1", "returned")).rejects.toThrow(/not out/);
    await expect(key(cast.staff, unit, "Front door 1", "replaced")).rejects.toThrow(/Only a key marked lost/);
    await key(cast.staff, unit, "Front door 1", "lost");
    await expect(key(cast.staff, unit, "Front door 1", "lost")).rejects.toThrow(/already marked lost/);
    await expect(key(cast.staff, unit, "Front door 1", "issued", { toWhom: "Someone" })).rejects.toThrow(/marked lost/);
    await key(cast.caretaker, unit, "Front door 1", "replaced");
    const log = await db.sql.query<{ seq: number; key_label: string; action: "issued"; to_whom: string; lease_id: string | null; occurred_at: string }>(
      "select seq::int, key_label, action, to_whom, lease_id, occurred_at::text from rentals.key_log where unit_id = $1 order by seq", [unit]);
    expect(log.map((row) => row.action)).toEqual(["issued", "returned", "lost", "replaced"]);
    expect(keyStates(log)).toMatchObject([{ label: "Front door 1", state: "in" }]);
  });

  it("a key needs a name, and someone to go to", async () => {
    const unit = await makeUnit(db, property);
    await expect(key(cast.staff, unit, "  ", "issued", { toWhom: "A" })).rejects.toThrow(/which key/);
    await expect(key(cast.staff, unit, "Gate", "issued")).rejects.toThrow(/who the key is given to/);
    await expect(key(cast.staff, unit, "Gate", "borrowed", { toWhom: "A" })).rejects.toThrow(/what happened/);
    await expect(key(cast.staff, unit, "Gate", "issued", { tenant: true })).rejects.toThrow(/no active lease/);
  });

  it("rule 26: marking a key lost is for office staff and is written to the audit log", async () => {
    const unit = await makeUnit(db, property);
    await key(cast.caretaker, unit, "Gate", "issued", { toWhom: "Test Guard" });
    await expect(key(cast.caretaker, unit, "Gate", "lost")).rejects.toThrow(/Only office staff can mark a key lost/);
    const [row] = await key(cast.staff, unit, "Gate", "lost");
    const audit = await db.sql.query<{ actor_id: string }>("select actor_id from rentals.audit_log where action = 'key.lost' and record_id = $1", [row.id]);
    expect(audit).toEqual([{ actor_id: cast.staff.id }]);
  });

  it("the key log is append-only and nobody writes it directly", async () => {
    const unit = await makeUnit(db, property);
    const [row] = await key(cast.staff, unit, "Gate", "issued", { toWhom: "Test Guard" });
    await expect(db.sql.query("update rentals.key_log set note = 'x' where id = $1", [row.id])).rejects.toThrow();
    await expect(db.sql.query("delete from rentals.key_log where id = $1", [row.id])).rejects.toThrow();
    await expect(call(cast.admin, "insert into rentals.key_log (unit_id, property_id, key_label, action) values ($1, $2, 'Gate', 'returned')", [unit, property])).rejects.toThrow(/permission denied/);
  });

  it("a key works for a bed as well", async () => {
    const unit = await makeUnit(db, property, { rent_mode: "by_bed", type: "room" });
    const bed = await makeBed(db, unit);
    await key(cast.caretaker, unit, "Locker 1", "issued", { toWhom: "Test Person", bed });
    expect(await db.sql.query("select 1 from rentals.key_log where bed_id = $1 and property_id = $2", [bed, property])).toHaveLength(1);
  });

  it("a lease cannot be ended while a key issued under it is still out, unless staff mark it lost", async () => {
    const tenant = await money.person();
    const unit = await money.unitForRent();
    const { leaseId } = await money.draftLease(tenant, unit);
    await call(cast.staff, "select rentals.save_lease_terms($1, current_date - 60, current_date - 1, $2, 5, 0, 0)", [leaseId, 1_000_000]);
    await call(cast.staff, "select rentals.activate_lease($1)", [leaseId]);
    await key(cast.caretaker, unit, "Front door 1", "issued", { tenant: true });
    await key(cast.caretaker, unit, "Front door 2", "issued", { tenant: true });
    // A key given to someone else is not the lease's.
    await key(cast.caretaker, unit, "Gate", "issued", { toWhom: "Test Guard" });
    const [row] = await db.sql.query<{ lease_id: string; to_whom: string }>("select lease_id, to_whom from rentals.key_log where unit_id = $1 and key_label = 'Front door 1'", [unit]);
    expect(row).toEqual({ lease_id: leaseId, to_whom: "The tenant" });

    // Rule 19 (step 15): the move-out checklist comes first.
    await money.completeChecklist(leaseId, "move_out");
    await expect(call(cast.staff, "select rentals.end_lease($1, '')", [leaseId])).rejects.toThrow(/key issued under this lease is still out \(Front door 1, Front door 2\)/);
    await key(cast.caretaker, unit, "Front door 1", "returned");
    await expect(call(cast.staff, "select rentals.end_lease($1, '')", [leaseId])).rejects.toThrow(/still out \(Front door 2\)/);
    await key(cast.staff, unit, "Front door 2", "lost");
    await call(cast.staff, "select rentals.end_lease($1, '')", [leaseId]);
    expect((await db.sql.query<{ status: string }>("select status from rentals.leases where id = $1", [leaseId]))[0].status).toBe("ended");
  });
});

describe("RLS: key_log, per role", () => {
  let unit: string;
  beforeAll(async () => {
    unit = await makeUnit(db, property);
    await key(cast.staff, unit, "Gate", "issued", { toWhom: "Test Guard" });
  });
  const sees = async (actor: Actor) => (await call(actor, "select 1 from rentals.key_log where unit_id = $1", [unit])).length;

  it("staff, admin and the property's caretaker read it", async () => {
    for (const actor of [cast.staff, cast.admin, cast.caretaker]) expect(await sees(actor)).toBe(1);
  });

  it("a caretaker of another property, a tenant and an employee read nothing and cannot record a key", async () => {
    for (const actor of [otherCaretaker, cast.tenant, cast.employee]) {
      expect(await sees(actor)).toBe(0);
      await expect(key(actor, unit, "Gate", "returned")).rejects.toThrow(/could not be found/);
    }
    await expect(call("anon", "select 1 from rentals.key_log")).rejects.toThrow(/permission denied/);
    await expect(key("anon", unit, "Gate", "returned")).rejects.toThrow(/permission denied/);
  });
});

describe("rule 24: meter readings", () => {
  it("the first reading is the starting point; the next keeps what came before", async () => {
    const unit = await makeUnit(db, property);
    const first = await read(cast.caretaker, unit, "electric", 1000, { date: "2026-11-01" });
    const second = await read(cast.caretaker, unit, "electric", 1120.5, { date: "2026-12-01" });
    const rows = await db.sql.query("select id, is_baseline, reading::float, previous_reading::float, previous_read_date::text, property_id from rentals.meter_readings where unit_id = $1 order by seq", [unit]);
    expect(rows).toEqual([
      { id: first, is_baseline: true, reading: 1000, previous_reading: null, previous_read_date: null, property_id: property },
      { id: second, is_baseline: false, reading: 1120.5, previous_reading: 1000, previous_read_date: "2026-11-01", property_id: property },
    ]);
  });

  it("a reading lower than the one before is refused; the same number is allowed; each meter is its own", async () => {
    const unit = await makeUnit(db, property);
    await read(cast.staff, unit, "electric", 500, { date: "2026-11-01" });
    await expect(read(cast.staff, unit, "electric", 499.99, { date: "2026-11-02" })).rejects.toThrow(/cannot be lower than the one before it \(500\.00\)/);
    await read(cast.staff, unit, "electric", 500, { date: "2026-11-02" });
    await read(cast.staff, unit, "water", 20, { date: "2026-11-02" });
    await expect(read(cast.staff, unit, "electric", 600, { date: "2026-10-01" })).rejects.toThrow(/Enter a date on or after it/);
    await expect(read(cast.staff, unit, "electric", 600, { date: "2999-01-01" })).rejects.toThrow(/cannot be in the future/);
    await expect(read(cast.staff, unit, "gas", 1)).rejects.toThrow(/Choose the electricity meter or the water meter/);
    await expect(read(cast.staff, unit, "electric", -1)).rejects.toThrow(/number shown on the meter/);
    // The table itself holds the rule, whatever writes it.
    await expect(
      db.sql.query("insert into rentals.meter_readings (unit_id, property_id, meter_type, reading, read_date, previous_reading, previous_read_date) values ($1, $2, 'electric', 10, current_date, 500, current_date)", [unit, property]),
    ).rejects.toThrow(/meter_readings_not_lower/);
  });

  it("a replaced meter starts again: office staff only, with a reason, audited", async () => {
    const unit = await makeUnit(db, property);
    await read(cast.staff, unit, "water", 900, { date: "2026-11-01" });
    await expect(read(cast.caretaker, unit, "water", 3, { date: "2026-11-05", newMeter: true, note: "Meter replaced" })).rejects.toThrow(/Only office staff can start a new meter/);
    await expect(read(cast.staff, unit, "water", 3, { date: "2026-11-05", newMeter: true })).rejects.toThrow(/why the meter starts again/);
    const id = await read(cast.staff, unit, "water", 3, { date: "2026-11-05", newMeter: true, note: "Meter replaced" });
    expect((await db.sql.query<{ is_baseline: boolean }>("select is_baseline from rentals.meter_readings where id = $1", [id]))[0].is_baseline).toBe(true);
    expect(await db.sql.query("select 1 from rentals.audit_log where action = 'meter.new_baseline' and record_id = $1", [id])).toHaveLength(1);
  });

  it("rule 27: a photo must be in the private bucket, in the folder of the person who took it", async () => {
    const unit = await makeUnit(db, property);
    const mine = `${cast.caretaker.id}/meters/${randomUUID()}.jpg`;
    const id = await read(cast.caretaker, unit, "electric", 10, { date: "2026-11-01", photo: mine });
    expect((await db.sql.query<{ photo_path: string }>("select photo_path from rentals.meter_readings where id = $1", [id]))[0].photo_path).toBe(mine);
    await expect(read(cast.caretaker, unit, "electric", 11, { photo: `${cast.staff.id}/meters/${randomUUID()}.jpg` })).rejects.toThrow(/could not be attached/);
    await expect(read(cast.caretaker, unit, "electric", 11, { photo: "https://example.test/meter.jpg" })).rejects.toThrow(/could not be attached/);
    await expect(read(cast.caretaker, unit, "electric", 11, { photo: `${cast.caretaker.id}/meters/${randomUUID()}.pdf` })).rejects.toThrow(/could not be attached/);
  });

  it("readings change only inside a rule; only the latest uncharged reading can be deleted, by office staff", async () => {
    const unit = await makeUnit(db, property);
    const first = await read(cast.staff, unit, "electric", 10, { date: "2026-11-01" });
    const second = await read(cast.staff, unit, "electric", 20, { date: "2026-11-02" });
    await expect(db.sql.query("update rentals.meter_readings set reading = 5 where id = $1", [first])).rejects.toThrow();
    await expect(db.sql.query("delete from rentals.meter_readings where id = $1", [first])).rejects.toThrow();
    await expect(call(cast.caretaker, "select rentals.delete_meter_reading($1)", [second])).rejects.toThrow(/Only office staff/);
    await expect(call(cast.staff, "select rentals.delete_meter_reading($1)", [first])).rejects.toThrow(/Only the latest reading/);
    await call(cast.staff, "select rentals.delete_meter_reading($1)", [second]);
    expect(await db.sql.query("select 1 from rentals.audit_log where action = 'meter_reading.deleted' and record_id = $1", [second])).toHaveLength(1);
  });
});

describe("rule 24: a reading becomes one utility charge on the active lease", () => {
  const setRate = (key: string, value: number) => db.sql.query("update rentals.settings set value = $2::jsonb where key = $1", [key, JSON.stringify(value)]);

  it("staff charge a reading once; the amount is what was used times the rate", async () => {
    const { leaseId, unit } = await money.activeLease();
    await read(cast.caretaker, unit, "electric", 1000, { date: "2026-11-01" });
    const reading = await read(cast.caretaker, unit, "electric", 1120.5, { date: "2026-12-01" });

    await setRate("electric_rate_centavos", 0);
    await expect(call(cast.staff, "select rentals.charge_meter_reading($1)", [reading])).rejects.toThrow(/electricity rate is not set/);
    await setRate("electric_rate_centavos", 1200); // ₱12.00 per kWh

    for (const actor of [cast.caretaker, cast.tenant, cast.employee]) {
      await expect(call(actor, "select rentals.charge_meter_reading($1)", [reading])).rejects.toThrow(/Only office staff/);
    }
    const [{ id: chargeId }] = await call(cast.staff, "select rentals.charge_meter_reading($1) as id", [reading]);
    const [charge] = await db.sql.query(
      "select lease_id, type, amount_centavos::int as amount, period_start::text, period_end::text, (due_date - rentals.manila_today()) as due_in, description, status, source_table, source_id from rentals.charges where id = $1",
      [chargeId],
    );
    // 120.5 kWh × ₱12.00 = ₱1,446.00
    expect(charge).toEqual({
      lease_id: leaseId, type: "utility", amount: 144_600, period_start: "2026-11-01", period_end: "2026-12-01", due_in: 7,
      description: "Electricity: 120.50 kWh at ₱12.00", status: "unpaid", source_table: "meter_readings", source_id: reading,
    });
    const [row] = await db.sql.query("select charge_id, rate_centavos::int as rate, charged_by from rentals.meter_readings where id = $1", [reading]);
    expect(row).toEqual({ charge_id: chargeId, rate: 1200, charged_by: cast.staff.id });

    await expect(call(cast.staff, "select rentals.charge_meter_reading($1)", [reading])).rejects.toThrow(/already charged/);
    await expect(call(cast.staff, "select rentals.delete_meter_reading($1)", [reading])).rejects.toThrow(/turned into a charge/);
    // The table holds "once" as well.
    await expect(
      db.sql.query("insert into rentals.charges (lease_id, type, amount_centavos, due_date, source_table, source_id) values ($1, 'utility', 100, current_date, 'meter_readings', $2)", [leaseId, reading]),
    ).rejects.toThrow(/charges_one_per_meter_reading/);

    // A charge voided by staff can be made again from the same reading.
    await call(cast.staff, "select rentals.void_charge($1, 'Wrong rate')", [chargeId]);
    const [{ id: again }] = await call(cast.staff, "select rentals.charge_meter_reading($1) as id", [reading]);
    expect(again).not.toBe(chargeId);
  });

  it("what cannot be charged: the first reading, no use, no active lease, a unit rented by the bed", async () => {
    await setRate("water_rate_centavos", 5000);
    const empty = await makeUnit(db, property);
    const first = await read(cast.staff, empty, "water", 5, { date: "2026-11-01" });
    await expect(call(cast.staff, "select rentals.charge_meter_reading($1)", [first])).rejects.toThrow(/first reading of the meter/);
    const same = await read(cast.staff, empty, "water", 5, { date: "2026-11-02" });
    await expect(call(cast.staff, "select rentals.charge_meter_reading($1)", [same])).rejects.toThrow(/Nothing was used/);
    const more = await read(cast.staff, empty, "water", 8, { date: "2026-11-03" });
    await expect(call(cast.staff, "select rentals.charge_meter_reading($1)", [more])).rejects.toThrow(/no active lease on this unit/);

    const shared = await makeUnit(db, property, { rent_mode: "by_bed", type: "room" });
    await read(cast.staff, shared, "water", 5, { date: "2026-11-01" });
    const sharedNext = await read(cast.staff, shared, "water", 9, { date: "2026-11-02" });
    await expect(call(cast.staff, "select rentals.charge_meter_reading($1)", [sharedNext])).rejects.toThrow(/rented by the bed/);
    await expect(call(cast.staff, "select rentals.charge_meter_reading($1)", [randomUUID()])).rejects.toThrow(/could not be found/);
  });
});

describe("RLS: meter_readings, per role", () => {
  let unit: string;
  beforeAll(async () => {
    unit = await makeUnit(db, property);
    await read(cast.staff, unit, "electric", 1, { date: "2026-11-01" });
  });
  const sees = async (actor: Actor) => (await call(actor, "select 1 from rentals.meter_readings where unit_id = $1", [unit])).length;

  it("staff, admin and the property's caretaker read; the caretaker also records", async () => {
    for (const actor of [cast.staff, cast.admin, cast.caretaker]) expect(await sees(actor)).toBe(1);
    await read(cast.caretaker, unit, "electric", 2, { date: "2026-11-02" });
  });

  it("a caretaker of another property, a tenant and an employee read nothing and record nothing", async () => {
    for (const actor of [otherCaretaker, cast.tenant, cast.employee]) {
      expect(await sees(actor)).toBe(0);
      await expect(read(actor, unit, "electric", 9)).rejects.toThrow(/could not be found/);
    }
    await expect(call("anon", "select 1 from rentals.meter_readings")).rejects.toThrow(/permission denied/);
  });

  it("nobody writes the table directly", async () => {
    for (const actor of [cast.admin, cast.staff, cast.caretaker]) {
      await expect(call(actor, "insert into rentals.meter_readings (unit_id, property_id, meter_type, reading, read_date, is_baseline) values ($1, $2, 'water', 1, current_date, true)", [unit, property])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.meter_readings set reading = 0 where unit_id = $1", [unit])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.meter_readings where unit_id = $1", [unit])).rejects.toThrow(/permission denied/);
    }
  });
});

describe("rule 27: opening a meter photo (supabase/owner-sql/private_file_links.sql)", () => {
  it("with the owner's policy, a caretaker of the same property opens a meter photo; others do not", async () => {
    const unit = await makeUnit(db, property);
    const photo = `${cast.staff.id}/meters/${randomUUID()}.jpg`;
    const stray = `${cast.staff.id}/meters/${randomUUID()}.jpg`;
    await read(cast.staff, unit, "electric", 1, { date: "2026-11-01", photo });
    await db.sql.query("insert into storage.objects (bucket_id, name) values ('rentals-private', $1), ('rentals-private', $2)", [photo, stray]);
    const visible = (actor: Actor) => call<{ name: string }>(actor, "select name from storage.objects where name = any($1)", [[photo, stray]]).then((rows) => rows.map((row) => row.name));

    // Before the owner adds the policy: the uploader's folder and office staff only (0007).
    expect(await visible(cast.caretaker)).toEqual([]);
    await db.pg.exec(readFileSync(fileURLToPath(new URL("../../supabase/owner-sql/private_file_links.sql", import.meta.url)), "utf8"));
    expect(await visible(cast.caretaker)).toEqual([photo]);
    expect(await visible(otherCaretaker)).toEqual([]);
    expect(await visible(cast.tenant)).toEqual([]);
    expect(await visible(cast.employee)).toEqual([]);
    expect((await visible(cast.staff)).sort()).toEqual([photo, stray].sort());
    await expect(call("anon", "select rentals.private_file_readable($1)", [photo])).rejects.toThrow(/permission denied/);
  });
});
