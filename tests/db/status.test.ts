import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MANUAL_STATUSES, STATUSES } from "@/lib/inventory/constants";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { addPhoto, applyStatus, makeBed, makeProperty, makeReadyUnit, makeUnit } from "../helpers/inventory";

let db: TestDb;
let cast: Cast;
let otherCaretaker: { id: string };
let propertyA: string;
let propertyB: string;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  otherCaretaker = { id: await db.createUser("caretaker.b@example.test", { role: "caretaker" }) };
  propertyA = await makeProperty(db, "Test Property A");
  propertyB = await makeProperty(db, "Test Property B");
  await db.as(cast.admin, (run) =>
    run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2), ($3, $4)", [
      propertyA, cast.caretaker.id, propertyB, otherCaretaker.id,
    ]),
  );
});
afterAll(() => db.close());

type Target = { unitId: string } | { bedId: string };
const args = (target: Target) => ["unitId" in target ? target.unitId : null, "bedId" in target ? target.bedId : null];

const statusOf = async (target: Target) => {
  const [row] = await db.sql.query<{ status: string; available_from: string | null }>(
    `select status, available_from::text from rentals.${"unitId" in target ? "units" : "beds"} where id = $1`,
    ["unitId" in target ? target.unitId : target.bedId],
  );
  return row.status;
};

const setByHand = (actor: Actor, target: Target, status: string, reason = "Checked on site") =>
  db.as(actor, (run) => run("select rentals.set_status($1, $2, $3, $4)", [...args(target), status, reason]));

const log = (target: Target) =>
  db.sql.query<{ old_status: string | null; new_status: string; source: string; reason: string; actor_id: string | null }>(
    `select old_status, new_status, source, reason, actor_id from rentals.status_log
     where ${"unitId" in target ? "unit_id" : "bed_id"} = $1 order by created_at, (old_status is not null)`,
    ["unitId" in target ? target.unitId : target.bedId],
  );

/** Leases and reservations exist in their smallest form; only the privileged connection writes them. */
const insertRow = async (table: "leases" | "reservations", target: Target, status: string) => {
  const [row] = await db.as("app_rentals", (run) =>
    run<{ id: string }>(`insert into rentals.${table} (unit_id, bed_id, status) values ($1, $2, $3) returning id`, [...args(target), status]),
  );
  return row.id;
};
const moveRow = (table: "leases" | "reservations", id: string, status: string) =>
  db.as("app_rentals", (run) => run(`update rentals.${table} set status = $2 where id = $1`, [id, status]));

async function availableUnit() {
  const unitId = await makeUnit(db, propertyA);
  await applyStatus(db, { unitId }, "available");
  return unitId;
}

async function roomWithBeds(statuses: string[]) {
  const unitId = await makeUnit(db, propertyA, { rent_mode: "by_bed", type: "room" });
  const beds: string[] = [];
  for (const status of statuses) {
    const bedId = await makeBed(db, unitId);
    if (status !== "draft") await applyStatus(db, { bedId }, status, { availableFrom: status === "notice" ? "2031-03-01" : null });
    beds.push(bedId);
  }
  return { unitId, beds };
}

describe("rule 1: a unit rented by the bed is never leased", () => {
  it("rule 1: a lease or a reservation on a unit rented by the bed is refused; on its bed it is accepted", async () => {
    const { unitId, beds } = await roomWithBeds(["available", "available"]);
    await expect(insertRow("leases", { unitId }, "draft")).rejects.toThrow(/only its beds can be leased or reserved/);
    await expect(insertRow("reservations", { unitId }, "active")).rejects.toThrow(/only its beds can be leased or reserved/);
    await expect(insertRow("leases", { bedId: beds[0] }, "active")).resolves.toBeTypeOf("string");
    await expect(insertRow("reservations", { bedId: beds[1] }, "active")).resolves.toBeTypeOf("string");
  });

  it("rule 1: a unit with a lease or reservation of its own cannot become rented by the bed", async () => {
    const leased = await availableUnit();
    await insertRow("leases", { unitId: leased }, "draft");
    await expect(db.sql.query("update rentals.units set rent_mode = 'by_bed' where id = $1", [leased])).rejects.toThrow(/cannot be changed to rented by the bed/);
    const held = await availableUnit();
    const hold = await insertRow("reservations", { unitId: held }, "active");
    await moveRow("reservations", hold, "cancelled");
    await expect(db.sql.query("update rentals.units set rent_mode = 'by_bed' where id = $1", [held])).rejects.toThrow(/cannot be changed to rented by the bed/);
  });

  it("rule 1: a lease or reservation is for exactly one unit or one bed, and stays there", async () => {
    const unitId = await availableUnit();
    const other = await availableUnit();
    await expect(db.as("app_rentals", (run) => run("insert into rentals.leases (status) values ('draft')"))).rejects.toThrow(/leases_one_target/);
    await expect(db.as("app_rentals", (run) => run("insert into rentals.reservations (status) values ('active')"))).rejects.toThrow(/reservations_one_target/);
    const lease = await insertRow("leases", { unitId }, "draft");
    await expect(db.as("app_rentals", (run) => run("update rentals.leases set unit_id = $2 where id = $1", [lease, other]))).rejects.toThrow(/cannot be moved/);
  });
});

describe("rule 2: one status from the list", () => {
  it("rule 2: the rule code cannot set a status outside the seven", async () => {
    const unitId = await makeUnit(db, propertyA);
    await expect(applyStatus(db, { unitId }, "sold")).rejects.toThrow(/units_status_check/);
    expect(STATUSES).toHaveLength(7);
  });
});

describe("rule 3: occupied comes only from a lease, reserved only from a reservation", () => {
  it("rule 3: no role can set occupied or reserved by hand", async () => {
    const unitId = await availableUnit();
    for (const role of ["staff", "admin"] as const) {
      await expect(setByHand(cast[role], { unitId }, "occupied")).rejects.toThrow(/Neither is set by hand/);
      await expect(setByHand(cast[role], { unitId }, "reserved")).rejects.toThrow(/Neither is set by hand/);
      await expect(setByHand(cast[role], { unitId }, "notice")).rejects.toThrow(/Draft, Available, Maintenance or Inactive only/);
    }
    expect(await statusOf({ unitId })).toBe("available");
    expect(MANUAL_STATUSES).toEqual(["draft", "available", "maintenance", "inactive"]);
  });

  it("rule 3: nobody can write the status column directly, not even an admin", async () => {
    const unitId = await availableUnit();
    const room = await roomWithBeds(["available"]);
    for (const role of ["tenant", "employee", "caretaker", "staff", "admin"] as const) {
      await expect(db.as(cast[role], (run) => run("update rentals.units set status = 'occupied' where id = $1", [unitId]))).rejects.toThrow(/permission denied/);
      await expect(db.as(cast[role], (run) => run("update rentals.beds set status = 'occupied' where id = $1", [room.beds[0]]))).rejects.toThrow(/permission denied/);
      await expect(db.as(cast[role], (run) => run("update rentals.units set available_from = '2031-01-01' where id = $1", [unitId]))).rejects.toThrow(/permission denied/);
    }
    await expect(db.as("anon", (run) => run("update rentals.units set status = 'occupied' where id = $1", [unitId]))).rejects.toThrow(/permission denied/);
  });

  it("rule 3: even the privileged connection cannot change a status except through the rule function", async () => {
    const unitId = await availableUnit();
    await expect(db.as("app_rentals", (run) => run("update rentals.units set status = 'occupied' where id = $1", [unitId]))).rejects.toThrow(/only through the status rules/);
    await expect(db.sql.query("update rentals.units set status = 'reserved' where id = $1", [unitId])).rejects.toThrow(/only through the status rules/);
    for (const role of ["tenant", "caretaker", "staff", "admin"] as const) {
      await expect(
        db.as(cast[role], (run) => run("select rentals.status_apply($1, null, 'occupied', 'lease', '')", [unitId])),
      ).rejects.toThrow(/permission denied/);
    }
  });

  it("rule 3: an active lease sets occupied", async () => {
    const unitId = await availableUnit();
    const lease = await insertRow("leases", { unitId }, "draft");
    expect(await statusOf({ unitId })).toBe("available");
    await moveRow("leases", lease, "active");
    expect(await statusOf({ unitId })).toBe("occupied");
    expect((await log({ unitId })).at(-1)).toMatchObject({ old_status: "available", new_status: "occupied", source: "lease" });
  });

  it("rule 3: a reservation sets reserved, whether it is waiting for payment or active", async () => {
    for (const status of ["pending_payment", "active"]) {
      const unitId = await availableUnit();
      await insertRow("reservations", { unitId }, status);
      expect(await statusOf({ unitId })).toBe("reserved");
      expect((await log({ unitId })).at(-1)).toMatchObject({ old_status: "available", new_status: "reserved", source: "reservation" });
    }
  });

  it("rule 3: a place that is not available cannot be reserved", async () => {
    const unitId = await makeUnit(db, propertyA); // draft
    await expect(insertRow("reservations", { unitId }, "active")).rejects.toThrow(/not available/);
    await applyStatus(db, { unitId }, "maintenance");
    await expect(insertRow("reservations", { unitId }, "pending_payment")).rejects.toThrow(/not available/);
  });
});

describe("rule 5: setting a status by hand", () => {
  for (const role of ["staff", "admin"] as const) {
    it(`rule 5: ${role} may set draft, available, maintenance and inactive, with a reason`, async () => {
      const unitId = await makeUnit(db, propertyA);
      for (const status of ["available", "maintenance", "inactive", "draft"]) {
        await setByHand(cast[role], { unitId }, status, `Because ${status}`);
        expect(await statusOf({ unitId })).toBe(status);
      }
      const room = await roomWithBeds(["draft"]);
      await setByHand(cast[role], { bedId: room.beds[0] }, "available");
      expect(await statusOf({ bedId: room.beds[0] })).toBe("available");
    });
  }

  it("rule 5: a reason is required", async () => {
    const unitId = await makeUnit(db, propertyA);
    await expect(setByHand(cast.staff, { unitId }, "available", "")).rejects.toThrow(/Give a reason/);
    await expect(setByHand(cast.staff, { unitId }, "available", "  ")).rejects.toThrow(/Give a reason/);
    await expect(setByHand(cast.staff, { unitId }, "available", "x".repeat(501))).rejects.toThrow(/500 characters/);
    expect(await statusOf({ unitId })).toBe("draft");
  });

  it("rule 5: refused while there is an active lease", async () => {
    const unitId = await availableUnit();
    const lease = await insertRow("leases", { unitId }, "active");
    for (const status of MANUAL_STATUSES) {
      await expect(setByHand(cast.admin, { unitId }, status)).rejects.toThrow(/active lease/);
    }
    expect(await statusOf({ unitId })).toBe("occupied");
    // A draft lease is not an active one.
    const other = await availableUnit();
    await insertRow("leases", { unitId: other }, "draft");
    await setByHand(cast.admin, { unitId: other }, "maintenance");
    expect(lease).toBeTypeOf("string");
  });

  it("rule 5: refused while there is a live hold, and allowed again once the hold is over", async () => {
    const unitId = await availableUnit();
    const hold = await insertRow("reservations", { unitId }, "pending_payment");
    for (const status of MANUAL_STATUSES) {
      await expect(setByHand(cast.staff, { unitId }, status)).rejects.toThrow(/live hold/);
    }
    await moveRow("reservations", hold, "active");
    await expect(setByHand(cast.staff, { unitId }, "maintenance")).rejects.toThrow(/live hold/);
    await moveRow("reservations", hold, "cancelled");
    await setByHand(cast.staff, { unitId }, "maintenance");
    expect(await statusOf({ unitId })).toBe("maintenance");
  });

  for (const role of ["tenant", "employee", "caretaker"] as const) {
    it(`rule 5: ${role} cannot set a status, even on a property they look after`, async () => {
      const unitId = await makeUnit(db, propertyA);
      await expect(setByHand(cast[role], { unitId }, "available")).rejects.toThrow(/Only office staff/);
      expect(await statusOf({ unitId })).toBe("draft");
    });
  }

  it("rule 5: a visitor cannot call the function at all", async () => {
    const unitId = await makeUnit(db, propertyA);
    await expect(setByHand("anon", { unitId }, "available")).rejects.toThrow(/permission denied/);
  });

  it("rule 5: setting the status it already has, or a unit that does not exist, is refused", async () => {
    const unitId = await makeUnit(db, propertyA);
    await expect(setByHand(cast.staff, { unitId }, "draft")).rejects.toThrow(/already has that status/);
    await expect(setByHand(cast.staff, { unitId: "00000000-0000-4000-8000-00000000abcd" }, "available")).rejects.toThrow(/does not exist/);
    await expect(db.as(cast.staff, (run) => run("select rentals.set_status(null, null, 'available', 'why not')"))).rejects.toThrow(/one unit or one bed/);
  });

  it("rule 26: a status set by hand is written to the audit log with who, before, after and the reason", async () => {
    const unitId = await makeUnit(db, propertyA);
    await setByHand(cast.staff, { unitId }, "available", "Ready after cleaning");
    const audit = await db.sql.query("select actor_id, actor_role, action, table_name, before, after, note from rentals.audit_log where record_id = $1", [unitId]);
    expect(audit).toEqual([
      {
        actor_id: cast.staff.id,
        actor_role: "staff",
        action: "unit.status_set",
        table_name: "units",
        before: { status: "draft" },
        after: { status: "available" },
        note: "Ready after cleaning",
      },
    ]);
    const room = await roomWithBeds(["draft"]);
    await setByHand(cast.admin, { bedId: room.beds[0] }, "maintenance", "Broken slat");
    const bedAudit = await db.sql.query("select action, note from rentals.audit_log where record_id = $1", [room.beds[0]]);
    expect(bedAudit).toEqual([{ action: "bed.status_set", note: "Broken slat" }]);
  });
});

describe("rule 6: a unit rented by the bed takes its status from its beds", () => {
  const cases: [string[], string][] = [
    [[], "draft"],
    [["draft", "draft"], "draft"],
    [["inactive", "inactive"], "inactive"],
    [["inactive", "draft"], "draft"],
    [["occupied", "occupied"], "occupied"],
    [["occupied", "inactive"], "occupied"],
    [["occupied", "available"], "available"],
    [["maintenance", "available", "reserved"], "available"],
    [["occupied", "reserved"], "reserved"],
    [["occupied", "notice"], "notice"],
    [["reserved", "notice"], "reserved"],
    [["occupied", "maintenance", "notice", "reserved"], "maintenance"],
    [["maintenance", "draft"], "maintenance"],
  ];
  for (const [beds, expected] of cases) {
    it(`rule 6: beds [${beds.join(", ") || "none"}] make the unit ${expected}`, async () => {
      const room = await roomWithBeds(beds);
      expect(await statusOf({ unitId: room.unitId })).toBe(expected);
    });
  }

  it("rule 6: the unit follows each change of a bed, and each derived change is logged as derived", async () => {
    const room = await roomWithBeds(["draft", "draft"]);
    await setByHand(cast.staff, { bedId: room.beds[0] }, "available");
    expect(await statusOf({ unitId: room.unitId })).toBe("available");
    const lease = await insertRow("leases", { bedId: room.beds[0] }, "active");
    expect(await statusOf({ unitId: room.unitId })).toBe("occupied"); // the other bed is a draft, so not counted
    await setByHand(cast.staff, { bedId: room.beds[1] }, "available");
    expect(await statusOf({ unitId: room.unitId })).toBe("available");
    await insertRow("leases", { bedId: room.beds[1] }, "active");
    expect(await statusOf({ unitId: room.unitId })).toBe("occupied");
    await moveRow("leases", lease, "ended");
    expect(await statusOf({ unitId: room.unitId })).toBe("available");
    const rows = await log({ unitId: room.unitId });
    expect(rows.map((row) => `${row.new_status}:${row.source}`)).toEqual([
      "draft:created", "available:derived", "occupied:derived", "available:derived", "occupied:derived", "available:derived",
    ]);
  });

  it("rule 6: a derived notice carries the earliest date of its beds", async () => {
    const room = await roomWithBeds(["occupied"]);
    const second = await makeBed(db, room.unitId);
    await applyStatus(db, { bedId: second }, "notice", { availableFrom: "2031-02-15" });
    const [unit] = await db.sql.query("select status, available_from::text from rentals.units where id = $1", [room.unitId]);
    expect(unit).toEqual({ status: "notice", available_from: "2031-02-15" });
  });

  it("rule 6: it is never set by hand, nor by rule code under another name", async () => {
    const room = await roomWithBeds(["available"]);
    await expect(setByHand(cast.admin, { unitId: room.unitId }, "maintenance")).rejects.toThrow(/follows its beds/);
    await expect(applyStatus(db, { unitId: room.unitId }, "maintenance", { source: "system" })).rejects.toThrow(/follows its beds/);
    expect(await statusOf({ unitId: room.unitId })).toBe("available");
  });

  it("rule 6: deleting a bed, or switching a unit to by-the-bed, recomputes it", async () => {
    const room = await roomWithBeds(["available", "maintenance"]);
    await db.sql.query("delete from rentals.beds where id = $1", [room.beds[0]]);
    expect(await statusOf({ unitId: room.unitId })).toBe("maintenance");
    const unitId = await availableUnit();
    await db.sql.query("update rentals.units set rent_mode = 'by_bed', type = 'room' where id = $1", [unitId]);
    expect(await statusOf({ unitId })).toBe("draft");
  });
});

describe("rule 7: at most one active lease and one live hold", () => {
  it("rule 7: the four partial unique indexes exist", async () => {
    const rows = await db.sql.query<{ indexname: string; indexdef: string }>(
      "select indexname, indexdef from pg_indexes where schemaname = 'rentals' and tablename in ('leases', 'reservations') and indexdef like 'CREATE UNIQUE%' and (indexname like '%one_active_per%' or indexname like '%one_live_per%') order by 1",
    );
    expect(rows.map((row) => row.indexname)).toEqual([
      "leases_one_active_per_bed", "leases_one_active_per_unit", "reservations_one_live_per_bed", "reservations_one_live_per_unit",
    ]);
    for (const row of rows) expect(row.indexdef).toMatch(/WHERE/);
    expect(rows[1].indexdef).toMatch(/status = 'active'/);
    expect(rows[3].indexdef).toMatch(/pending_payment/);
    expect(rows[3].indexdef).toMatch(/'active'/);
  });

  // PGlite is one connection, so the two inserts run one after the other; what
  // makes "exactly one" hold between two connections is the unique index itself.
  it("rule 7: of two active leases inserted for the same unit, exactly one succeeds", async () => {
    const unitId = await availableUnit();
    await expect(insertRow("leases", { unitId }, "active")).resolves.toBeTypeOf("string");
    await expect(insertRow("leases", { unitId }, "active")).rejects.toThrow(/leases_one_active_per_unit/);
    expect(await db.sql.query("select count(*)::int as n from rentals.leases where unit_id = $1 and status = 'active'", [unitId])).toEqual([{ n: 1 }]);
  });

  it("rule 7: the same holds inside one statement, for a bed, and when a draft lease is activated", async () => {
    const room = await roomWithBeds(["available"]);
    const bedId = room.beds[0];
    await expect(
      db.as("app_rentals", (run) => run("insert into rentals.leases (bed_id, status) values ($1, 'active'), ($1, 'active')", [bedId])),
    ).rejects.toThrow(/leases_one_active_per_bed/);
    expect(await db.sql.query("select count(*)::int as n from rentals.leases where bed_id = $1", [bedId])).toEqual([{ n: 0 }]);
    await insertRow("leases", { bedId }, "active");
    const draft = await insertRow("leases", { bedId }, "draft");
    await expect(moveRow("leases", draft, "active")).rejects.toThrow(/leases_one_active_per_bed/);
  });

  it("rule 7: of two live holds inserted for the same unit or bed, exactly one succeeds", async () => {
    const unitId = await availableUnit();
    await expect(insertRow("reservations", { unitId }, "pending_payment")).resolves.toBeTypeOf("string");
    await expect(insertRow("reservations", { unitId }, "active")).rejects.toThrow(/reservations_one_live_per_unit/);
    expect(await db.sql.query("select count(*)::int as n from rentals.reservations where unit_id = $1", [unitId])).toEqual([{ n: 1 }]);

    const room = await roomWithBeds(["available"]);
    await expect(
      db.as("app_rentals", (run) =>
        run("insert into rentals.reservations (bed_id, status) values ($1, 'pending_payment'), ($1, 'pending_payment')", [room.beds[0]]),
      ),
    ).rejects.toThrow(/reservations_one_live_per_bed/);
    expect(await statusOf({ bedId: room.beds[0] })).toBe("available");
  });

  it("rule 7: history does not count: ended leases and finished holds can pile up", async () => {
    const unitId = await availableUnit();
    for (let round = 0; round < 2; round += 1) {
      const hold = await insertRow("reservations", { unitId }, "active");
      await moveRow("reservations", hold, "expired");
      const lease = await insertRow("leases", { unitId }, "active");
      await moveRow("leases", lease, "ended");
    }
    expect(await db.sql.query("select count(*)::int as n from rentals.leases where unit_id = $1", [unitId])).toEqual([{ n: 2 }]);
    expect(await statusOf({ unitId })).toBe("available");
  });
});

describe("rule 8: a released hold returns the place to available", () => {
  for (const end of ["expired", "declined", "cancelled"]) {
    it(`rule 8: a reservation that is ${end} returns the unit to available, in the same transaction`, async () => {
      const unitId = await availableUnit();
      const hold = await insertRow("reservations", { unitId }, "active");
      const seenInside = await db.as("app_rentals", async (run) => {
        await run("update rentals.reservations set status = $2 where id = $1", [hold, end]);
        const [row] = await run<{ status: string }>("select status from rentals.units where id = $1", [unitId]);
        return row.status;
      });
      expect(seenInside).toBe("available");
      expect((await log({ unitId })).at(-1)).toMatchObject({ old_status: "reserved", new_status: "available", source: "reservation", reason: `Reservation ${end}` });
    });
  }

  it("rule 8: if the transaction fails, neither the reservation nor the status changes", async () => {
    const unitId = await availableUnit();
    const hold = await insertRow("reservations", { unitId }, "pending_payment");
    await expect(
      db.as("app_rentals", async (run) => {
        await run("update rentals.reservations set status = 'expired' where id = $1", [hold]);
        throw new Error("something later in the same transaction failed");
      }),
    ).rejects.toThrow(/something later/);
    expect(await statusOf({ unitId })).toBe("reserved");
    expect(await db.sql.query("select status from rentals.reservations where id = $1", [hold])).toEqual([{ status: "pending_payment" }]);
  });

  it("rule 8: the same for a bed, and its unit follows", async () => {
    const room = await roomWithBeds(["available"]);
    const hold = await insertRow("reservations", { bedId: room.beds[0] }, "pending_payment");
    expect(await statusOf({ unitId: room.unitId })).toBe("reserved");
    await moveRow("reservations", hold, "expired");
    expect(await statusOf({ bedId: room.beds[0] })).toBe("available");
    expect(await statusOf({ unitId: room.unitId })).toBe("available");
  });

  it("rule 8: a hold converted to a lease does not free the place", async () => {
    const unitId = await availableUnit();
    const hold = await insertRow("reservations", { unitId }, "active");
    await insertRow("leases", { unitId }, "active");
    await moveRow("reservations", hold, "converted");
    expect(await statusOf({ unitId })).toBe("occupied");
  });
});

describe("rule 9: every status change writes one status_log row", () => {
  it("rule 9: creation, a change by hand, a reservation, its release and a lease each write exactly one row", async () => {
    const unitId = await makeUnit(db, propertyA);
    await setByHand(cast.staff, { unitId }, "available", "Ready to rent");
    const hold = await insertRow("reservations", { unitId }, "active");
    await moveRow("reservations", hold, "cancelled");
    const lease = await insertRow("leases", { unitId }, "active");
    await moveRow("leases", lease, "ended");
    expect(await log({ unitId })).toEqual([
      { old_status: null, new_status: "draft", source: "created", reason: "", actor_id: null },
      { old_status: "draft", new_status: "available", source: "manual", reason: "Ready to rent", actor_id: cast.staff.id },
      { old_status: "available", new_status: "reserved", source: "reservation", reason: "Reservation made", actor_id: null },
      { old_status: "reserved", new_status: "available", source: "reservation", reason: "Reservation cancelled", actor_id: null },
      { old_status: "available", new_status: "occupied", source: "lease", reason: "Lease activated", actor_id: null },
      { old_status: "occupied", new_status: "available", source: "lease", reason: "Lease ended", actor_id: null },
    ]);
  });

  it("rule 9: a bed's change is logged for the bed and, when the unit's status moves, once for the unit", async () => {
    const room = await roomWithBeds(["draft"]);
    await setByHand(cast.admin, { bedId: room.beds[0] }, "available", "Bed assembled");
    expect(await log({ bedId: room.beds[0] })).toEqual([
      { old_status: null, new_status: "draft", source: "created", reason: "", actor_id: null },
      { old_status: "draft", new_status: "available", source: "manual", reason: "Bed assembled", actor_id: cast.admin.id },
    ]);
    expect((await log({ unitId: room.unitId })).at(-1)).toMatchObject({ old_status: "draft", new_status: "available", source: "derived", reason: "Follows its beds" });
  });

  it("rule 9: nothing is logged when the status does not change", async () => {
    const unitId = await availableUnit();
    const before = (await log({ unitId })).length;
    await applyStatus(db, { unitId }, "available");
    await db.as(cast.staff, (run) => run("update rentals.units set name = 'Only renamed' where id = $1", [unitId]));
    expect((await log({ unitId })).length).toBe(before);
  });

  it("rule 9: the log cannot be edited, emptied or written by hand", async () => {
    await expect(db.sql.query("update rentals.status_log set reason = 'rewritten'")).rejects.toThrow(/append-only/);
    await expect(db.sql.query("delete from rentals.status_log")).rejects.toThrow(/append-only/);
    await expect(db.sql.query("truncate rentals.status_log")).rejects.toThrow(/append-only/);
    for (const role of ["tenant", "employee", "caretaker", "staff", "admin"] as const) {
      await expect(
        db.as(cast[role], (run) => run("insert into rentals.status_log (unit_id, property_id, new_status, source) values (gen_random_uuid(), $1, 'available', 'manual')", [propertyA])),
      ).rejects.toThrow(/permission denied/);
      await expect(db.as(cast[role], (run) => run("delete from rentals.status_log"))).rejects.toThrow(/permission denied/);
    }
  });
});

describe("rule 12: a unit or bed with history is never deleted", () => {
  it("rule 12: a unit with a lease or a reservation in its history cannot be deleted, even when it is over", async () => {
    const leased = await availableUnit();
    const lease = await insertRow("leases", { unitId: leased }, "active");
    await moveRow("leases", lease, "ended");
    await expect(db.as(cast.admin, (run) => run("delete from rentals.units where id = $1", [leased]))).rejects.toThrow(/Set it to Inactive instead/);
    const held = await availableUnit();
    const hold = await insertRow("reservations", { unitId: held }, "active");
    await moveRow("reservations", hold, "expired");
    await expect(db.as(cast.staff, (run) => run("delete from rentals.units where id = $1", [held]))).rejects.toThrow(/Set it to Inactive instead/);
    // It can be set inactive instead.
    await setByHand(cast.staff, { unitId: held }, "inactive", "No longer rented out");
    expect(await statusOf({ unitId: held })).toBe("inactive");
  });

  it("rule 12: the same for a bed, and for a unit whose bed has history", async () => {
    const room = await roomWithBeds(["available", "available"]);
    const lease = await insertRow("leases", { bedId: room.beds[0] }, "active");
    // From build step 9 an active lease is ended, never cancelled (0013 leases_guard).
    await moveRow("leases", lease, "ended");
    await expect(db.as(cast.admin, (run) => run("delete from rentals.beds where id = $1", [room.beds[0]]))).rejects.toThrow(/Set it to Inactive instead/);
    await expect(db.as(cast.admin, (run) => run("delete from rentals.units where id = $1", [room.unitId]))).rejects.toThrow(/Set it to Inactive instead/);
    await db.as(cast.admin, (run) => run("delete from rentals.beds where id = $1", [room.beds[1]]));
  });

  it("rule 12: one with no history can be deleted by office staff once unpublished; the deletion is audited and its log is kept", async () => {
    const unitId = await makeReadyUnit(db, propertyA);
    await addPhoto(db, { unitId });
    await db.as(cast.staff, (run) => run("update rentals.units set published = true where id = $1", [unitId]));
    await expect(db.as(cast.staff, (run) => run("delete from rentals.units where id = $1", [unitId]))).rejects.toThrow(/Unpublish it before deleting/);
    await db.as(cast.staff, (run) => run("update rentals.units set published = false where id = $1", [unitId]));
    const gone = await db.as(cast.staff, (run) => run("delete from rentals.units where id = $1 returning id", [unitId]));
    expect(gone).toHaveLength(1);
    expect(await db.sql.query("select id from rentals.unit_media where unit_id = $1", [unitId])).toEqual([]);
    expect(await db.sql.query("select actor_id, action from rentals.audit_log where record_id = $1 and action = 'unit.deleted'", [unitId])).toEqual([
      { actor_id: cast.staff.id, action: "unit.deleted" },
    ]);
    expect((await log({ unitId })).length).toBeGreaterThan(0);
  });

  for (const role of ["tenant", "employee", "caretaker"] as const) {
    it(`rule 12: ${role} cannot delete a unit or a bed`, async () => {
      const room = await roomWithBeds(["draft"]);
      expect(await db.as(cast[role], (run) => run("delete from rentals.units where id = $1 returning id", [room.unitId]))).toEqual([]);
      expect(await db.as(cast[role], (run) => run("delete from rentals.beds where id = $1 returning id", [room.beds[0]]))).toEqual([]);
    });
  }
});

describe("status_log: policies", () => {
  let unitA: string;
  let unitB: string;
  beforeAll(async () => {
    unitA = await makeUnit(db, propertyA);
    unitB = await makeUnit(db, propertyB);
  });
  const seen = (actor: Actor, unitId: string) =>
    db.as(actor, (run) => run("select id from rentals.status_log where unit_id = $1", [unitId])).then((rows) => rows.length);

  it("staff and admin read the log of every property", async () => {
    for (const role of ["staff", "admin"] as const) {
      expect(await seen(cast[role], unitA)).toBe(1);
      expect(await seen(cast[role], unitB)).toBe(1);
    }
  });

  it("a caretaker reads the log of their own properties only", async () => {
    expect(await seen(cast.caretaker, unitA)).toBe(1);
    expect(await seen(cast.caretaker, unitB)).toBe(0);
    expect(await seen(otherCaretaker, unitA)).toBe(0);
    expect(await seen(otherCaretaker, unitB)).toBe(1);
  });

  it("tenant and employee read none; a visitor is refused", async () => {
    expect(await db.as(cast.tenant, (run) => run("select id from rentals.status_log"))).toEqual([]);
    expect(await db.as(cast.employee, (run) => run("select id from rentals.status_log"))).toEqual([]);
    await expect(db.as("anon", (run) => run("select id from rentals.status_log"))).rejects.toThrow(/permission denied/);
  });
});

// Reading opened with the step that built each table out (reservations: step 8,
// tests/db/bookings.test.ts; leases: step 9, tests/db/leasing.test.ts).
// Direct writes stay closed to every role.
const READ_OPENED: ReadonlySet<string> = new Set(["reservations", "leases"]);

describe("leases and reservations: policies on direct access", () => {
  for (const table of ["leases", "reservations"] as const) {
    for (const role of ["tenant", "employee", "caretaker", "staff", "admin"] as const) {
      it(`${table}: ${role} cannot write it directly${READ_OPENED.has(table) ? "" : ", nor read it yet"}`, async () => {
        const unitId = await availableUnit();
        if (!READ_OPENED.has(table)) {
          await expect(db.as(cast[role], (run) => run(`select id from rentals.${table}`))).rejects.toThrow(/permission denied/);
        }
        await expect(
          db.as(cast[role], (run) => run(`insert into rentals.${table} (unit_id, status) values ($1, 'active')`, [unitId])),
        ).rejects.toThrow(/permission denied/);
        await expect(db.as(cast[role], (run) => run(`update rentals.${table} set status = 'cancelled'`))).rejects.toThrow(/permission denied/);
        await expect(db.as(cast[role], (run) => run(`delete from rentals.${table}`))).rejects.toThrow(/permission denied/);
      });
    }
    it(`${table}: a visitor is refused`, async () => {
      await expect(db.as("anon", (run) => run(`select id from rentals.${table}`))).rejects.toThrow(/permission denied/);
      await expect(db.as("anon", (run) => run(`insert into rentals.${table} (status) values ('active')`))).rejects.toThrow(/permission denied/);
    });
    it(`${table}: only the listed statuses are accepted`, async () => {
      const unitId = await availableUnit();
      await expect(insertRow(table, { unitId }, "paused")).rejects.toThrow(new RegExp(`${table}_status_check`));
    });
  }
});
