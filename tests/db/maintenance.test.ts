import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { applyStatus, makeBed, makeListedBed, makeProperty, makeUnit } from "../helpers/inventory";
import { leasing } from "../helpers/leasing";

/** Build step 16: maintenance tickets (rules 10, 12, 19, 25, 26, 27). Everything here is made up for the test. */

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
  kit = leasing(db, cast, property);
});
afterAll(() => db.close());

const call = <T = Record<string, string>>(actor: Actor, text: string, params: unknown[] = []) => db.as(actor, (run) => run<T>(text, params));
const one = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await db.sql.query<T>(text, params))[0];
const statusOf = async (target: { unit: string } | { bed: string }) =>
  "unit" in target
    ? (await one<{ status: string }>("select status from rentals.units where id = $1", [target.unit])).status
    : (await one<{ status: string }>("select status from rentals.beds where id = $1", [target.bed])).status;
const open = (actor: Actor, place: { unit?: string; bed?: string }, options: { title?: string; blocking?: boolean; asset?: string; condition?: string; photos?: string[] } = {}) =>
  call(actor, "select rentals.open_ticket($1, $2, $3, '', $4, $5, $6, $7) as id", [
    place.unit ?? null, place.bed ?? null, options.title ?? "Leaking tap", options.blocking ?? false, options.asset ?? null, options.condition ?? null, options.photos ?? null,
  ]).then((rows) => rows[0].id);
const ticket = (id: string) =>
  one<{ status: string; is_blocking: boolean; cost: number | null; resolution_note: string; closed_by: string | null; property_id: string }>(
    "select status, is_blocking, cost_centavos::int as cost, resolution_note, closed_by, property_id from rentals.maintenance_tickets where id = $1", [id]);
const availableUnit = async () => {
  const unit = await makeUnit(db, property);
  await applyStatus(db, { unitId: unit }, "available");
  return unit;
};

describe("rule 10: a blocking ticket and the status of a vacant place", () => {
  it("a blocking ticket on an available unit sets it to maintenance; closing the last one returns it to available", async () => {
    const unit = await availableUnit();
    const plain = await open(cast.caretaker, { unit });
    expect(await statusOf({ unit })).toBe("available");
    const first = await open(cast.caretaker, { unit }, { blocking: true });
    expect(await statusOf({ unit })).toBe("maintenance");
    expect(await one("select old_status, new_status, source from rentals.status_log where unit_id = $1 and new_status = 'maintenance'", [unit])).toEqual({ old_status: "available", new_status: "maintenance", source: "ticket" });
    const second = await open(cast.staff, { unit }, { blocking: true, title: "Broken door" });
    await call(cast.caretaker, "select rentals.resolve_ticket($1, 'Fixed')", [first]);
    // One blocking ticket is still open.
    expect(await statusOf({ unit })).toBe("maintenance");
    await call(cast.staff, "select rentals.cancel_ticket($1, 'Reported twice')", [second]);
    expect(await statusOf({ unit })).toBe("available");
    // The ticket that is not blocking never mattered.
    expect((await ticket(plain)).status).toBe("open");
  });

  it("switching the flag on and off does the same, and is written to the audit log", async () => {
    const unit = await availableUnit();
    const id = await open(cast.caretaker, { unit });
    await call(cast.caretaker, "select rentals.set_ticket_blocking($1, true)", [id]);
    expect(await statusOf({ unit })).toBe("maintenance");
    await call(cast.staff, "select rentals.set_ticket_blocking($1, false)", [id]);
    expect(await statusOf({ unit })).toBe("available");
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.audit_log where action = 'ticket.blocking_set' and record_id = $1", [id])).n).toBe(2);
  });

  it("a blocking ticket on an occupied unit does not change its status; when the lease ends the unit goes to maintenance (rule 19)", async () => {
    const tenant = await kit.person();
    const unit = await kit.unitForRent();
    const { leaseId } = await kit.draftLease(tenant, unit);
    await call(cast.staff, "select rentals.save_lease_terms($1, current_date - 60, current_date - 1, $2, 5, 0, 0)", [leaseId, 1_000_000]);
    await call(cast.staff, "select rentals.activate_lease($1)", [leaseId]);
    const id = await open(cast.caretaker, { unit }, { blocking: true });
    expect(await statusOf({ unit })).toBe("occupied");
    await kit.moveOutAndEnd(leaseId);
    expect(await statusOf({ unit })).toBe("maintenance");
    await call(cast.caretaker, "select rentals.resolve_ticket($1, 'Fixed')", [id]);
    expect(await statusOf({ unit })).toBe("available");
  });

  it("a blocking ticket resolved while the unit is still occupied leaves it occupied, and the lease then ends to available", async () => {
    const tenant = await kit.person();
    const unit = await kit.unitForRent();
    const { leaseId } = await kit.draftLease(tenant, unit);
    await call(cast.staff, "select rentals.save_lease_terms($1, current_date - 60, current_date - 1, $2, 5, 0, 0)", [leaseId, 1_000_000]);
    await call(cast.staff, "select rentals.activate_lease($1)", [leaseId]);
    const id = await open(cast.caretaker, { unit }, { blocking: true });
    await call(cast.caretaker, "select rentals.resolve_ticket($1, 'Fixed')", [id]);
    expect(await statusOf({ unit })).toBe("occupied");
    await kit.moveOutAndEnd(leaseId);
    expect(await statusOf({ unit })).toBe("available");
  });

  it("a reserved place keeps its status; when the hold is released with the ticket still open it goes to maintenance", async () => {
    const tenant = await kit.person();
    const unit = await kit.unitForRent();
    const applicationId = await kit.applyFor(tenant, unit);
    await call(cast.staff, "select rentals.approve_application($1, '')", [applicationId]);
    const [{ id: reservationId }] = await call(cast.staff, "select rentals.place_hold($1, null, '') as id", [applicationId]);
    expect(await statusOf({ unit })).toBe("reserved");
    await open(cast.caretaker, { unit }, { blocking: true });
    expect(await statusOf({ unit })).toBe("reserved");
    await call(cast.staff, "select rentals.end_reservation($1, 'cancelled', 'Changed their mind')", [reservationId]);
    expect(await statusOf({ unit })).toBe("maintenance");
  });

  it("a place staff set to Maintenance by hand stays there when a blocking ticket closes; a draft place is left alone", async () => {
    const unit = await availableUnit();
    await call(cast.staff, "select rentals.set_status($1, null, 'maintenance', 'Repainting')", [unit]);
    const id = await open(cast.caretaker, { unit }, { blocking: true });
    await call(cast.caretaker, "select rentals.resolve_ticket($1, 'Fixed')", [id]);
    expect(await statusOf({ unit })).toBe("maintenance");
    const draft = await makeUnit(db, property);
    const other = await open(cast.caretaker, { unit: draft }, { blocking: true });
    expect(await statusOf({ unit: draft })).toBe("draft");
    await call(cast.caretaker, "select rentals.cancel_ticket($1, 'Not needed')", [other]);
    expect(await statusOf({ unit: draft })).toBe("draft");
  });

  it("a bed: its own blocking ticket, or one on its room, sets it to maintenance; the room follows its beds", async () => {
    const { unitId, bedId } = await makeListedBed(db, property);
    const second = await makeBed(db, unitId);
    await applyStatus(db, { bedId: second }, "available");
    const onBed = await open(cast.caretaker, { bed: bedId }, { blocking: true });
    expect(await statusOf({ bed: bedId })).toBe("maintenance");
    expect(await statusOf({ bed: second })).toBe("available");
    expect(await statusOf({ unit: unitId })).toBe("available");
    const onRoom = await open(cast.caretaker, { unit: unitId }, { blocking: true, title: "No water in the room" });
    expect(await statusOf({ bed: second })).toBe("maintenance");
    expect(await statusOf({ unit: unitId })).toBe("maintenance");
    await call(cast.caretaker, "select rentals.resolve_ticket($1, 'Fixed')", [onRoom]);
    expect(await statusOf({ bed: second })).toBe("available");
    // The first bed still has its own ticket.
    expect(await statusOf({ bed: bedId })).toBe("maintenance");
    await call(cast.caretaker, "select rentals.resolve_ticket($1, 'Fixed')", [onBed]);
    expect(await statusOf({ bed: bedId })).toBe("available");
  });
});

describe("working on a ticket", () => {
  it("open, start, resolve; a closed ticket is final", async () => {
    const unit = await makeUnit(db, property);
    const id = await open(cast.caretaker, { unit });
    expect(await one("select status, reported_by, property_id, lease_id from rentals.maintenance_tickets where id = $1", [id])).toEqual({ status: "open", reported_by: cast.caretaker.id, property_id: property, lease_id: null });
    await call(cast.caretaker, "select rentals.start_ticket($1)", [id]);
    await expect(call(cast.caretaker, "select rentals.start_ticket($1)", [id])).rejects.toThrow(/already started/);
    await call(cast.caretaker, "select rentals.resolve_ticket($1, 'Washer replaced')", [id]);
    expect(await ticket(id)).toMatchObject({ status: "resolved", resolution_note: "Washer replaced", closed_by: cast.caretaker.id, cost: null });
    for (const text of ["select rentals.start_ticket($1)", "select rentals.resolve_ticket($1, 'Again')", "select rentals.cancel_ticket($1, 'Again')", "select rentals.set_ticket_blocking($1, true)"]) {
      await expect(call(cast.staff, text, [id])).rejects.toThrow(/This ticket is closed/);
    }
  });

  it("a ticket needs a title, a place the caller works on, and a reason to cancel", async () => {
    const unit = await makeUnit(db, property);
    await expect(open(cast.staff, { unit }, { title: "No" })).rejects.toThrow(/few words what is wrong/);
    await expect(open(cast.staff, {})).rejects.toThrow(/one unit or one bed/);
    const id = await open(cast.staff, { unit });
    await expect(call(cast.staff, "select rentals.cancel_ticket($1, '')", [id])).rejects.toThrow(/Give a reason/);
  });

  it("the cost is entered by office staff only, also after the ticket is resolved, and each change is audited", async () => {
    const unit = await makeUnit(db, property);
    const id = await open(cast.caretaker, { unit });
    await expect(call(cast.caretaker, "select rentals.resolve_ticket($1, 'Fixed', 150000)", [id])).rejects.toThrow(/Only office staff enter the cost/);
    await expect(call(cast.caretaker, "select rentals.set_ticket_cost($1, 150000)", [id])).rejects.toThrow(/Only office staff enter the cost/);
    await call(cast.staff, "select rentals.resolve_ticket($1, 'Fixed', 150000)", [id]);
    expect((await ticket(id)).cost).toBe(150_000);
    await call(cast.staff, "select rentals.set_ticket_cost($1, 175000)", [id]);
    expect((await ticket(id)).cost).toBe(175_000);
    await expect(call(cast.staff, "select rentals.set_ticket_cost($1, -1)", [id])).rejects.toThrow(/Enter the cost/);
    expect(await db.sql.query("select before, after from rentals.audit_log where action = 'ticket.cost_set' and record_id = $1", [id])).toEqual([
      { before: { cost_centavos: 150_000 }, after: { cost_centavos: 175_000 } },
    ]);
    const cancelled = await open(cast.staff, { unit });
    await call(cast.staff, "select rentals.cancel_ticket($1, 'Not needed')", [cancelled]);
    await expect(call(cast.staff, "select rentals.set_ticket_cost($1, 100)", [cancelled])).rejects.toThrow(/cancelled ticket has no cost/);
  });

  it("rule 25: a ticket changes the condition of the asset it names, and the history says so", async () => {
    const unit = await makeUnit(db, property);
    const other = await makeUnit(db, property);
    const [asset] = await call(cast.staff, "insert into rentals.assets (unit_id, name) values ($1, 'Test aircon (sample)') returning id", [unit]);
    await expect(open(cast.caretaker, { unit: other }, { asset: asset.id })).rejects.toThrow(/does not belong to this unit or bed/);
    await expect(open(cast.caretaker, { unit }, { condition: "damaged" })).rejects.toThrow(/Choose an item/);
    const id = await open(cast.caretaker, { unit }, { title: "Aircon not cooling", asset: asset.id, condition: "damaged" });
    expect((await one<{ condition: string }>("select condition from rentals.assets where id = $1", [asset.id])).condition).toBe("damaged");
    await call(cast.caretaker, "select rentals.resolve_ticket($1, 'Compressor replaced', null, 'good')", [id]);
    expect((await one<{ condition: string }>("select condition from rentals.assets where id = $1", [asset.id])).condition).toBe("good");
    expect(await db.sql.query("select old_condition, new_condition, source, source_id from rentals.asset_condition_log where asset_id = $1 and source = 'ticket' order by created_at, new_condition", [asset.id])).toEqual([
      { old_condition: "good", new_condition: "damaged", source: "ticket", source_id: id },
      { old_condition: "damaged", new_condition: "good", source: "ticket", source_id: id },
    ]);
    // An item with a ticket in its history is not deleted.
    await expect(call(cast.staff, "delete from rentals.assets where id = $1", [asset.id])).rejects.toThrow(/foreign key/);
  });

  it("rule 27: photos are in the private bucket, in the folder of the person adding them", async () => {
    const unit = await makeUnit(db, property);
    const mine = `${cast.caretaker.id}/tickets/${randomUUID()}.jpg`;
    await expect(open(cast.caretaker, { unit }, { photos: [`${cast.staff.id}/tickets/${randomUUID()}.jpg`] })).rejects.toThrow(/could not be attached/);
    await expect(open(cast.caretaker, { unit }, { photos: ["https://example.test/a.jpg"] })).rejects.toThrow(/could not be attached/);
    const id = await open(cast.caretaker, { unit }, { photos: [mine] });
    const more = `${cast.staff.id}/tickets/${randomUUID()}.png`;
    await call(cast.staff, "select rentals.add_ticket_photos($1, $2)", [id, [more]]);
    expect((await one<{ photos: string[] }>("select photos from rentals.maintenance_tickets where id = $1", [id])).photos).toEqual([mine, more]);
    await expect(call(cast.staff, "select rentals.add_ticket_photos($1, $2)", [id, [`${cast.caretaker.id}/tickets/${randomUUID()}.jpg`]])).rejects.toThrow(/could not be attached/);
  });

  it("rule 12: a unit with a ticket in its history cannot be deleted", async () => {
    const unit = await makeUnit(db, property);
    await open(cast.caretaker, { unit });
    await expect(call(cast.staff, "delete from rentals.units where id = $1", [unit])).rejects.toThrow(/foreign key/);
  });

  it("a ticket changes only through its rules", async () => {
    const unit = await makeUnit(db, property);
    const id = await open(cast.caretaker, { unit });
    await expect(db.sql.query("update rentals.maintenance_tickets set status = 'resolved', closed_at = now() where id = $1", [id])).rejects.toThrow(/changed only on its own screen/);
    await expect(db.sql.query("delete from rentals.maintenance_tickets where id = $1", [id])).rejects.toThrow();
  });
});

describe("a tenant's tickets", () => {
  it("a tenant opens a ticket for the place of their own active lease, reads it without the cost, and takes it back while open", async () => {
    const { leaseId, tenant, unit } = await kit.activeLease();
    const [{ id }] = await call(tenant, "select rentals.open_my_ticket($1, 'The tap is leaking', 'In the kitchen', $2) as id", [leaseId, [`${tenant.id}/tickets/${randomUUID()}.jpg`]]);
    expect(await one("select unit_id, lease_id, reported_by, is_blocking from rentals.maintenance_tickets where id = $1", [id])).toEqual({ unit_id: unit, lease_id: leaseId, reported_by: tenant.id, is_blocking: false });
    const mine = await call<Record<string, unknown>>(tenant, "select * from rentals.my_tickets()");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id, title: "The tap is leaking", status: "open" });
    expect(Object.keys(mine[0])).not.toContain("cost_centavos");
    // The table itself gives a tenant nothing.
    expect(await call(tenant, "select 1 from rentals.maintenance_tickets")).toHaveLength(0);
    await call(tenant, "select rentals.cancel_my_ticket($1)", [id]);
    expect(await ticket(id)).toMatchObject({ status: "cancelled", resolution_note: "Cancelled by the tenant" });

    const [{ id: second }] = await call(tenant, "select rentals.open_my_ticket($1, 'No hot water') as id", [leaseId]);
    await call(cast.caretaker, "select rentals.start_ticket($1)", [second]);
    await expect(call(tenant, "select rentals.cancel_my_ticket($1)", [second])).rejects.toThrow(/has started or it is closed/);
  });

  it("not for someone else's lease, not for a draft lease, and never the staff functions", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const stranger = await kit.person();
    await expect(call(stranger, "select rentals.open_my_ticket($1, 'The tap is leaking')", [leaseId])).rejects.toThrow(/place of your active lease/);
    const draft = await kit.draftLease(stranger, await kit.unitForRent());
    await expect(call(stranger, "select rentals.open_my_ticket($1, 'The tap is leaking')", [draft.leaseId])).rejects.toThrow(/place of your active lease/);
    const [{ id }] = await call(tenant, "select rentals.open_my_ticket($1, 'The tap is leaking') as id", [leaseId]);
    expect(await call(stranger, "select * from rentals.my_tickets()")).toHaveLength(0);
    await expect(call(stranger, "select rentals.cancel_my_ticket($1)", [id])).rejects.toThrow(/could not be found/);
    for (const text of ["select rentals.start_ticket($1)", "select rentals.resolve_ticket($1, 'x')", "select rentals.cancel_ticket($1, 'reason')", "select rentals.set_ticket_blocking($1, true)", "select rentals.add_ticket_photos($1, '{}')"]) {
      await expect(call(tenant, text, [id])).rejects.toThrow(/could not be found/);
    }
    await expect(call(tenant, "select rentals.set_ticket_cost($1, 100)", [id])).rejects.toThrow(/Only office staff/);
    const unit = (await one<{ unit_id: string }>("select unit_id from rentals.leases where id = $1", [leaseId])).unit_id;
    await expect(open(tenant, { unit })).rejects.toThrow(/could not be found/);
  });
});

describe("RLS: maintenance_tickets, per role", () => {
  let unit: string;
  let id: string;
  beforeAll(async () => {
    unit = await makeUnit(db, property);
    id = await open(cast.staff, { unit });
  });
  const sees = async (actor: Actor) => (await call(actor, "select 1 from rentals.maintenance_tickets where id = $1", [id])).length;

  it("staff, admin and the property's caretaker read it", async () => {
    for (const actor of [cast.staff, cast.admin, cast.caretaker]) expect(await sees(actor)).toBe(1);
  });

  it("a caretaker of another property, a tenant and an employee read nothing and cannot work on it", async () => {
    for (const actor of [otherCaretaker, cast.tenant, cast.employee]) {
      expect(await sees(actor)).toBe(0);
      await expect(call(actor, "select rentals.start_ticket($1)", [id])).rejects.toThrow(/could not be found/);
      await expect(open(actor, { unit })).rejects.toThrow(/could not be found/);
    }
    await expect(call("anon", "select 1 from rentals.maintenance_tickets")).rejects.toThrow(/permission denied/);
    await expect(call("anon", "select * from rentals.my_tickets()")).rejects.toThrow(/permission denied/);
    await expect(open("anon", { unit })).rejects.toThrow(/permission denied/);
  });

  it("nobody writes the table directly", async () => {
    for (const actor of [cast.admin, cast.staff, cast.caretaker, cast.tenant]) {
      await expect(call(actor, "insert into rentals.maintenance_tickets (property_id, unit_id, title) values ($1, $2, 'Direct')", [property, unit])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.maintenance_tickets set cost_centavos = 1 where id = $1", [id])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.maintenance_tickets where id = $1", [id])).rejects.toThrow(/permission denied/);
    }
  });
});

describe("rule 27: opening a ticket photo (supabase/owner-sql/private_file_links.sql)", () => {
  it("the property's caretaker and the tenant who reported it open it; others do not", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const [{ id }] = await call(tenant, "select rentals.open_my_ticket($1, 'The tap is leaking') as id", [leaseId]);
    const path = `${cast.staff.id}/tickets/${randomUUID()}.jpg`;
    await call(cast.staff, "select rentals.add_ticket_photos($1, $2)", [id, [path]]);
    await db.sql.query("insert into storage.objects (bucket_id, name) values ('rentals-private', $1)", [path]);
    await db.pg.exec(readFileSync(fileURLToPath(new URL("../../supabase/owner-sql/private_file_links.sql", import.meta.url)), "utf8"));
    const visible = async (actor: Actor) => (await call(actor, "select 1 from storage.objects where name = $1", [path])).length;
    expect(await visible(cast.caretaker)).toBe(1);
    expect(await visible(tenant)).toBe(1);
    expect(await visible(otherCaretaker)).toBe(0);
    expect(await visible(cast.tenant)).toBe(0);
    expect(await visible(cast.employee)).toBe(0);
  });
});

describe("SPEC §4: the cost of a ticket is refused to a caretaker by the database (0022)", () => {
  let unit: string;
  let id: string;
  beforeAll(async () => {
    unit = await makeUnit(db, property);
    id = await open(cast.caretaker, { unit }, { title: "Cracked tile" });
    await call(cast.staff, "select rentals.resolve_ticket($1, 'Replaced', 120000)", [id]);
  });

  it("nobody reads the cost column from the table: not the caretaker of the property, not by naming it, not with *", async () => {
    for (const actor of [cast.caretaker, otherCaretaker, cast.tenant, cast.employee, cast.staff, cast.admin]) {
      await expect(call(actor, "select cost_centavos from rentals.maintenance_tickets where id = $1", [id])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "select * from rentals.maintenance_tickets where id = $1", [id])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "select 1 from rentals.maintenance_tickets where cost_centavos > 0")).rejects.toThrow(/permission denied/);
    }
    await expect(call("anon", "select id from rentals.maintenance_tickets")).rejects.toThrow(/permission denied/);
  });

  it("the caretaker still reads every other column of a ticket of their property", async () => {
    const [row] = await call<Record<string, unknown>>(cast.caretaker, "select id, number, title, status, is_blocking, resolution_note, photos, closed_at from rentals.maintenance_tickets where id = $1", [id]);
    expect(row).toMatchObject({ id, title: "Cracked tile", status: "resolved", resolution_note: "Replaced" });
  });

  it("ticket_costs() answers office staff, and gives everyone else no row", async () => {
    for (const actor of [cast.staff, cast.admin]) {
      expect(await call<{ ticket_id: string; cost: number }>(actor, "select ticket_id, cost_centavos::int as cost from rentals.ticket_costs($1)", [[id]])).toEqual([{ ticket_id: id, cost: 120000 }]);
    }
    for (const actor of [cast.caretaker, otherCaretaker, cast.tenant, cast.employee]) {
      expect(await call(actor, "select * from rentals.ticket_costs($1)", [[id]])).toEqual([]);
      expect(await call(actor, "select * from rentals.ticket_costs()")).toEqual([]);
    }
    await expect(call("anon", "select * from rentals.ticket_costs()")).rejects.toThrow(/permission denied/);
  });
});

describe("rules 5 and 10: not Available by hand while a blocking ticket is open (0022)", () => {
  it("set_status refuses Available on a unit with an open blocking ticket, and allows it once the ticket is closed", async () => {
    const unit = await availableUnit();
    const id = await open(cast.caretaker, { unit }, { blocking: true });
    expect(await statusOf({ unit })).toBe("maintenance");
    await expect(call(cast.staff, "select rentals.set_status($1, null, 'available', 'Looks fine to me')", [unit])).rejects.toThrow(/blocking maintenance ticket is open/);
    await expect(call(cast.admin, "select rentals.set_status($1, null, 'available', 'Looks fine to me')", [unit])).rejects.toThrow(/blocking maintenance ticket is open/);
    expect(await statusOf({ unit })).toBe("maintenance");
    // The other statuses staff may set by hand are still allowed.
    await call(cast.staff, "select rentals.set_status($1, null, 'inactive', 'Closed for the season')", [unit]);
    await expect(call(cast.staff, "select rentals.set_status($1, null, 'available', 'Open again')", [unit])).rejects.toThrow(/blocking maintenance ticket is open/);
    await call(cast.caretaker, "select rentals.resolve_ticket($1, 'Fixed')", [id]);
    await call(cast.staff, "select rentals.set_status($1, null, 'available', 'Open again')", [unit]);
    expect(await statusOf({ unit })).toBe("available");
  });

  it("the same for a bed, also when the blocking ticket is on its room as a whole", async () => {
    const room = await makeUnit(db, property, { rent_mode: "by_bed", type: "room" });
    const bed = await makeBed(db, room);
    await applyStatus(db, { bedId: bed }, "available");
    const id = await open(cast.staff, { unit: room }, { blocking: true });
    expect(await statusOf({ bed })).toBe("maintenance");
    await expect(call(cast.staff, "select rentals.set_status(null, $1, 'available', 'Looks fine to me')", [bed])).rejects.toThrow(/blocking maintenance ticket is open/);
    await call(cast.staff, "select rentals.set_ticket_blocking($1, false)", [id]);
    expect(await statusOf({ bed })).toBe("available");
  });
});
