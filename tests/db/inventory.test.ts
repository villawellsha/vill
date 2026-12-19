import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { addPhoto, makeBed, makeProperty, makeReadyUnit, makeUnit, photoPath } from "../helpers/inventory";

let db: TestDb;
let cast: Cast;
let otherCaretaker: { id: string };
let ownerId: string;
let propertyA: string;
let propertyB: string;
let unitA: string; // whole, property A
let unitB: string; // whole, property B
let roomA: string; // by_bed, property A
let bedA: string;
let photoA: string;
let photoB: string;
let photoBedA: string;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  otherCaretaker = { id: await db.createUser("caretaker.b@example.test", { role: "caretaker" }) };
  [{ id: ownerId }] = await db.sql.query<{ id: string }>(
    "insert into rentals.owners (name, contact, notes) values ('Test Owner', 'private contact', 'private note') returning id",
  );
  propertyA = await makeProperty(db, "Test Property A", { owner_id: ownerId, internal_notes: "internal A" });
  propertyB = await makeProperty(db, "Test Property B");
  await db.as(cast.admin, (run) =>
    run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2), ($3, $4)", [
      propertyA, cast.caretaker.id, propertyB, otherCaretaker.id,
    ]),
  );
  unitA = await makeUnit(db, propertyA, { code: "A-1" });
  unitB = await makeUnit(db, propertyB, { code: "B-1" });
  roomA = await makeUnit(db, propertyA, { code: "A-2", rent_mode: "by_bed", type: "room" });
  bedA = await makeBed(db, roomA, { code: "1" });
  photoA = await addPhoto(db, { unitId: unitA });
  photoB = await addPhoto(db, { unitId: unitB });
  photoBedA = await addPhoto(db, { bedId: bedA });
});
afterAll(() => db.close());

const ids = (actor: Actor, table: string) =>
  db.as(actor, (run) => run<{ id: string }>(`select id from rentals.${table}`)).then((rows) => rows.map((row) => row.id).sort());

describe("rule 1: everything that can be rented is a unit or a bed", () => {
  it("rule 1: a unit is rented whole or by the bed, and nothing else", async () => {
    await expect(makeUnit(db, propertyA, { rent_mode: "by_room" })).rejects.toThrow(/units_rent_mode_check/);
    await expect(makeUnit(db, propertyA, { type: "garage" })).rejects.toThrow(/units_type_check/);
  });

  it("rule 1: a bed can only be added to a unit rented by the bed", async () => {
    await expect(makeBed(db, unitA)).rejects.toThrow(/rented whole/);
    await expect(makeBed(db, roomA)).resolves.toBeTypeOf("string");
  });

  it("rule 1: a unit with beds cannot be switched to rented whole", async () => {
    await expect(db.sql.query("update rentals.units set rent_mode = 'whole' where id = $1", [roomA])).rejects.toThrow(/has beds/);
    const empty = await makeUnit(db, propertyA, { rent_mode: "by_bed", type: "room" });
    await expect(db.sql.query("update rentals.units set rent_mode = 'whole' where id = $1", [empty])).resolves.toBeDefined();
  });

  it("rule 1: a commercial space is rented whole, never by the bed", async () => {
    await expect(makeUnit(db, propertyA, { type: "commercial", rent_mode: "by_bed" })).rejects.toThrow(/units_commercial_whole_check/);
  });

  it("a unit stays in its property, a bed in its unit, and codes are unique within them", async () => {
    await expect(db.sql.query("update rentals.units set property_id = $2 where id = $1", [unitA, propertyB])).rejects.toThrow(/cannot be moved/);
    await expect(db.sql.query("update rentals.beds set unit_id = $2 where id = $1", [bedA, unitA])).rejects.toThrow(/cannot be moved/);
    await expect(makeUnit(db, propertyA, { code: "a-1" })).rejects.toThrow(/units_property_code_unique/);
    await expect(makeUnit(db, propertyB, { code: "A-1" })).resolves.toBeTypeOf("string");
    await expect(makeBed(db, roomA, { code: "1" })).rejects.toThrow(/beds_unit_code_unique/);
  });
});

describe("rule 2: a unit or bed has exactly one status", () => {
  it("rule 2: the status is one of the seven, and never empty", async () => {
    for (const table of ["units", "beds"]) {
      const allowed = await db.sql.query<{ def: string }>(
        `select pg_get_constraintdef(oid) as def from pg_constraint where conname = '${table}_status_check'`,
      );
      for (const status of ["draft", "available", "reserved", "occupied", "notice", "maintenance", "inactive"]) {
        expect(allowed[0].def).toContain(`'${status}'`);
      }
      expect(allowed[0].def.match(/'[a-z]+'::text/g)).toHaveLength(7);
      const [column] = await db.sql.query<{ is_nullable: string }>(
        "select is_nullable from information_schema.columns where table_schema = 'rentals' and table_name = $1 and column_name = 'status'",
        [table],
      );
      expect(column.is_nullable).toBe("NO");
    }
  });

  it("rule 2: a new unit or bed starts as draft, whatever is sent", async () => {
    const unit = await makeUnit(db, propertyA, { status: "occupied", available_from: "2030-01-01" });
    const bed = await makeBed(db, roomA, { status: "available" });
    expect(await db.sql.query("select status, available_from from rentals.units where id = $1", [unit])).toEqual([{ status: "draft", available_from: null }]);
    expect(await db.sql.query("select status from rentals.beds where id = $1", [bed])).toEqual([{ status: "draft" }]);
  });
});

describe("rule 11: rent and fees are set on the unit or bed", () => {
  it("rule 11: rent, deposit months, advance months and holding fee are columns of both units and beds", async () => {
    const rows = await db.sql.query<{ table_name: string; column_name: string }>(
      `select table_name, column_name from information_schema.columns
       where table_schema = 'rentals' and table_name in ('units', 'beds')
         and column_name in ('monthly_rent_centavos', 'deposit_months', 'advance_months', 'holding_fee_centavos')`,
    );
    expect(rows).toHaveLength(8);
  });

  it("rule 11 and rule 26: a change to rent or fees is written to the audit log with the values before and after", async () => {
    const unit = await makeUnit(db, propertyA, { monthly_rent_centavos: 1_200_000, deposit_months: 2, advance_months: 1 });
    await db.as(cast.staff, (run) =>
      run("update rentals.units set monthly_rent_centavos = 1300000, holding_fee_centavos = 200000 where id = $1", [unit]),
    );
    await db.as(cast.staff, (run) => run("update rentals.units set name = 'Renamed only' where id = $1", [unit]));
    const audit = await db.sql.query("select actor_id, action, before, after from rentals.audit_log where record_id = $1", [unit]);
    expect(audit).toEqual([
      {
        actor_id: cast.staff.id,
        action: "unit.terms_changed",
        before: { monthly_rent_centavos: 1_200_000, deposit_months: 2, advance_months: 1, holding_fee_centavos: 0 },
        after: { monthly_rent_centavos: 1_300_000, deposit_months: 2, advance_months: 1, holding_fee_centavos: 200_000 },
      },
    ]);

    const bed = await makeBed(db, roomA, { monthly_rent_centavos: 400_000 });
    await db.as(cast.admin, (run) => run("update rentals.beds set deposit_months = 1 where id = $1", [bed]));
    const bedAudit = await db.sql.query("select action from rentals.audit_log where record_id = $1", [bed]);
    expect(bedAudit).toEqual([{ action: "bed.terms_changed" }]);
  });

  it("money is whole centavos, never negative, and the holding fee is at most one month's rent", async () => {
    await expect(makeUnit(db, propertyA, { monthly_rent_centavos: -1 })).rejects.toThrow(/units_rent_check/);
    await expect(makeUnit(db, propertyA, { monthly_rent_centavos: 100_000, holding_fee_centavos: 100_001 })).rejects.toThrow(/units_holding_fee_check/);
    await expect(makeUnit(db, propertyA, { holding_fee_centavos: 1 })).rejects.toThrow(/units_holding_fee_check/);
    await expect(makeBed(db, roomA, { monthly_rent_centavos: 100_000, holding_fee_centavos: 100_001 })).rejects.toThrow(/beds_holding_fee_check/);
    await expect(makeUnit(db, propertyA, { deposit_months: 25 })).rejects.toThrow(/units_deposit_months_check/);
    const [type] = await db.sql.query<{ data_type: string }>(
      "select data_type from information_schema.columns where table_schema = 'rentals' and table_name = 'units' and column_name = 'monthly_rent_centavos'",
    );
    expect(type.data_type).toBe("bigint");
  });
});

describe("rule 12: publishing needs a photo, a monthly rent and a description", () => {
  const publish = (table: string, id: string) => db.as(cast.staff, (run) => run(`update rentals.${table} set published = true where id = $1`, [id]));

  it("rule 12: a unit cannot be published without a description", async () => {
    const unit = await makeUnit(db, propertyA, { monthly_rent_centavos: 900_000 });
    await addPhoto(db, { unitId: unit });
    await expect(publish("units", unit)).rejects.toThrow(/add a description/);
  });

  it("rule 12: a unit cannot be published without a monthly rent", async () => {
    const unit = await makeUnit(db, propertyA, { description: "Described." });
    await addPhoto(db, { unitId: unit });
    await expect(publish("units", unit)).rejects.toThrow(/set the monthly rent/);
    await db.sql.query("update rentals.units set monthly_rent_centavos = 0 where id = $1", [unit]);
    await expect(publish("units", unit)).rejects.toThrow(/set the monthly rent/);
  });

  it("rule 12: a unit cannot be published without a photo", async () => {
    const unit = await makeUnit(db, propertyA, { description: "Described.", monthly_rent_centavos: 900_000 });
    await expect(publish("units", unit)).rejects.toThrow(/at least one photo/);
  });

  it("rule 12: with all three it can be published, and then none of the three can be taken away", async () => {
    const unit = await makeReadyUnit(db, propertyA);
    await publish("units", unit);
    expect(await db.sql.query("select published from rentals.units where id = $1", [unit])).toEqual([{ published: true }]);
    await expect(db.as(cast.staff, (run) => run("update rentals.units set description = ' ' where id = $1", [unit]))).rejects.toThrow(/add a description/);
    await expect(db.as(cast.staff, (run) => run("update rentals.units set monthly_rent_centavos = null where id = $1", [unit]))).rejects.toThrow(/set the monthly rent/);
    await expect(db.as(cast.staff, (run) => run("delete from rentals.unit_media where unit_id = $1", [unit]))).rejects.toThrow(/needs at least one photo/);
    // A second photo makes the first one deletable.
    const second = await addPhoto(db, { unitId: unit });
    await db.as(cast.staff, (run) => run("delete from rentals.unit_media where unit_id = $1 and id <> $2", [unit, second]));
  });

  it("rule 12: a bed needs its own rent, and a description and a photo of its own or of its unit", async () => {
    const room = await makeUnit(db, propertyA, { rent_mode: "by_bed", type: "room" });
    const bed = await makeBed(db, room);
    await expect(publish("beds", bed)).rejects.toThrow(/set the monthly rent/);
    await db.sql.query("update rentals.beds set monthly_rent_centavos = 350000 where id = $1", [bed]);
    await expect(publish("beds", bed)).rejects.toThrow(/description to the unit/);
    await db.sql.query("update rentals.units set description = 'Shared room.' where id = $1", [room]);
    await expect(publish("beds", bed)).rejects.toThrow(/at least one photo/);
    const photo = await addPhoto(db, { bedId: bed });
    await publish("beds", bed);
    await expect(db.as(cast.staff, (run) => run("update rentals.units set description = '' where id = $1", [room]))).rejects.toThrow(/published bed uses this description/);
    await expect(db.as(cast.staff, (run) => run("delete from rentals.unit_media where id = $1", [photo]))).rejects.toThrow(/needs at least one photo/);
    // A photo of the unit is enough for the bed.
    await addPhoto(db, { unitId: room });
    await db.as(cast.staff, (run) => run("delete from rentals.unit_media where id = $1", [photo]));
  });

  it("rule 12: a unit rented by the bed is published without a rent of its own", async () => {
    const room = await makeUnit(db, propertyA, { rent_mode: "by_bed", type: "room", description: "Shared room." });
    await addPhoto(db, { unitId: room });
    await publish("units", room);
  });
});

describe("unit_media", () => {
  it("a photo belongs to a unit or to a bed, never both and never neither", async () => {
    await expect(db.sql.query("insert into rentals.unit_media (path) values ($1)", [photoPath()])).rejects.toThrow(/unit_media_one_parent/);
    await expect(
      db.sql.query("insert into rentals.unit_media (unit_id, bed_id, path) values ($1, $2, $3)", [unitA, bedA, photoPath()]),
    ).rejects.toThrow(/unit_media_one_parent/);
  });

  it("only a renamed file in the photos folder is accepted", async () => {
    for (const path of ["My Passport.jpg", "../x/photos/y.jpg", `${photoPath()}.exe`, "https://example.test/a.jpg"]) {
      await expect(db.sql.query("insert into rentals.unit_media (unit_id, path) values ($1, $2)", [unitA, path])).rejects.toThrow(/unit_media_path_check/);
    }
  });

  it("the first photo is the cover; choosing another moves the flag; deleting the cover promotes the next", async () => {
    const unit = await makeUnit(db, propertyA);
    const first = await addPhoto(db, { unitId: unit });
    const second = await addPhoto(db, { unitId: unit }, { sort_order: 1 });
    const third = await addPhoto(db, { unitId: unit }, { sort_order: 2 });
    const cover = () => db.sql.query<{ id: string }>("select id from rentals.unit_media where unit_id = $1 and is_cover", [unit]).then((rows) => rows.map((row) => row.id));
    expect(await cover()).toEqual([first]);
    await db.as(cast.staff, (run) => run("update rentals.unit_media set is_cover = true where id = $1", [third]));
    expect(await cover()).toEqual([third]);
    await db.as(cast.staff, (run) => run("delete from rentals.unit_media where id = $1", [third]));
    expect(await cover()).toEqual([first]);
    expect(second).toBeTypeOf("string");
  });

  it("rule 26: a deleted photo is written to the audit log", async () => {
    const unit = await makeUnit(db, propertyA);
    const photo = await addPhoto(db, { unitId: unit }, { caption: "Front" });
    await db.as(cast.admin, (run) => run("delete from rentals.unit_media where id = $1", [photo]));
    const audit = await db.sql.query<{ actor_id: string; action: string; before: { caption: string } }>(
      "select actor_id, action, before from rentals.audit_log where record_id = $1",
      [photo],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actor_id: cast.admin.id, action: "unit_media.deleted", before: { caption: "Front", unit_id: unit } });
  });
});

describe("properties: the full table", () => {
  it("kind is residential, commercial or mixed; the map point is both numbers or neither", async () => {
    await expect(makeProperty(db, "Bad kind", { kind: "industrial" })).rejects.toThrow(/properties_kind_check/);
    await expect(makeProperty(db, "Half a point", { latitude: 14.5 })).rejects.toThrow(/properties_map_point_check/);
    await expect(makeProperty(db, "Off the globe", { latitude: 95, longitude: 10 })).rejects.toThrow(/properties_map_point_check/);
    await expect(makeProperty(db, "With a point", { latitude: 14.5, longitude: 121.0 })).resolves.toBeTypeOf("string");
  });

  it("the area gets an address-safe slug", async () => {
    const id = await makeProperty(db, "Slug test", { area: "  San José / North-Side 2 " });
    expect(await db.sql.query("select area_slug from rentals.properties where id = $1", [id])).toEqual([{ area_slug: "san-jos-north-side-2" }]);
  });

  it("an admin deletes an empty property through delete_property; it is refused while units remain, and for staff", async () => {
    const empty = await makeProperty(db, "Made by mistake");
    await expect(db.as(cast.staff, (run) => run("select rentals.delete_property($1)", [empty]))).rejects.toThrow(/Only an admin/);
    await expect(db.as(cast.caretaker, (run) => run("select rentals.delete_property($1)", [empty]))).rejects.toThrow(/Only an admin/);
    await expect(db.as("anon", (run) => run("select rentals.delete_property($1)", [empty]))).rejects.toThrow(/permission denied/);
    await expect(db.as(cast.admin, (run) => run("select rentals.delete_property($1)", [propertyA]))).rejects.toThrow(/still has units/);
    await db.as(cast.admin, (run) => run("select rentals.delete_property($1)", [empty]));
    expect(await db.sql.query("select id from rentals.properties where id = $1", [empty])).toEqual([]);
    const audit = await db.sql.query("select actor_id, action from rentals.audit_log where record_id = $1", [empty]);
    expect(audit).toEqual([{ actor_id: cast.admin.id, action: "property.deleted" }]);
  });
});

describe("owners: policies", () => {
  for (const role of ["staff", "admin"] as const) {
    it(`${role}: reads, adds and edits owners`, async () => {
      expect(await ids(cast[role], "owners")).toContain(ownerId);
      const [made] = await db.as(cast[role], (run) =>
        run<{ id: string; created_by: string }>("insert into rentals.owners (name) values ($1) returning id, created_by", [`Owner by ${role}`]),
      );
      expect(made.created_by).toBe(cast[role].id);
      const changed = await db.as(cast[role], (run) => run("update rentals.owners set contact = 'x' where id = $1 returning id", [made.id]));
      expect(changed).toHaveLength(1);
    });
  }

  for (const role of ["tenant", "employee", "caretaker"] as const) {
    it(`${role}: reads no owner and cannot add, change or delete one`, async () => {
      expect(await ids(cast[role], "owners")).toEqual([]);
      await expect(db.as(cast[role], (run) => run("insert into rentals.owners (name) values ('Sneaked in')"))).rejects.toThrow(/row-level security/);
      expect(await db.as(cast[role], (run) => run("update rentals.owners set name = 'Hacked' returning id"))).toEqual([]);
      expect(await db.as(cast[role], (run) => run("delete from rentals.owners returning id"))).toEqual([]);
    });
  }

  it("a visitor is refused outright", async () => {
    await expect(db.as("anon", (run) => run("select id from rentals.owners"))).rejects.toThrow(/permission denied/);
    await expect(db.as("anon", (run) => run("insert into rentals.owners (name) values ('x')"))).rejects.toThrow(/permission denied/);
  });

  it("staff cannot delete an owner; an admin can, unless a property names the owner", async () => {
    const [spare] = await db.sql.query<{ id: string }>("insert into rentals.owners (name) values ('Spare') returning id");
    expect(await db.as(cast.staff, (run) => run("delete from rentals.owners where id = $1 returning id", [spare.id]))).toEqual([]);
    await expect(db.as(cast.admin, (run) => run("delete from rentals.owners where id = $1", [ownerId]))).rejects.toThrow(/properties_owner_fk/);
    expect(await db.as(cast.admin, (run) => run("delete from rentals.owners where id = $1 returning id", [spare.id]))).toHaveLength(1);
  });
});

describe("units, beds, unit_media: policies", () => {
  it("staff and admin read every unit, bed and photo", async () => {
    for (const role of ["staff", "admin"] as const) {
      expect(await ids(cast[role], "units")).toEqual(expect.arrayContaining([unitA, unitB, roomA]));
      expect(await ids(cast[role], "beds")).toContain(bedA);
      expect(await ids(cast[role], "unit_media")).toEqual(expect.arrayContaining([photoA, photoB, photoBedA]));
    }
  });

  it("a caretaker reads only what belongs to the properties they are assigned to", async () => {
    const mine = await ids(cast.caretaker, "units");
    expect(mine).toEqual(expect.arrayContaining([unitA, roomA]));
    expect(mine).not.toContain(unitB);
    expect(await ids(cast.caretaker, "beds")).toContain(bedA);
    const photos = await ids(cast.caretaker, "unit_media");
    expect(photos).toEqual(expect.arrayContaining([photoA, photoBedA]));
    expect(photos).not.toContain(photoB);
  });

  it("a caretaker on another property reads none of it", async () => {
    const theirs = await ids(otherCaretaker, "units");
    expect(theirs).toContain(unitB);
    expect(theirs).not.toContain(unitA);
    expect(theirs).not.toContain(roomA);
    expect(await ids(otherCaretaker, "beds")).toEqual([]);
    expect(await ids(otherCaretaker, "unit_media")).toEqual([photoB]);
    expect(await db.as(otherCaretaker, (run) => run("select id from rentals.units where id = $1", [unitA]))).toEqual([]);
  });

  it("tenant and employee read nothing through these tables", async () => {
    for (const role of ["tenant", "employee"] as const) {
      for (const table of ["units", "beds", "unit_media"]) expect(await ids(cast[role], table)).toEqual([]);
    }
  });

  for (const role of ["staff", "admin"] as const) {
    it(`${role}: adds and edits units, beds and photos`, async () => {
      const [unit] = await db.as(cast[role], (run) =>
        run<{ id: string; created_by: string; status: string }>(
          "insert into rentals.units (property_id, code, name, type, rent_mode) values ($1, $2, 'Made', 'room', 'by_bed') returning id, created_by, status",
          [propertyB, `made-${role}`],
        ),
      );
      expect(unit).toMatchObject({ created_by: cast[role].id, status: "draft" });
      const [bed] = await db.as(cast[role], (run) =>
        run<{ id: string }>("insert into rentals.beds (unit_id, code, label) values ($1, 'x', 'Lower bunk') returning id", [unit.id]),
      );
      await db.as(cast[role], (run) => run("update rentals.beds set label = 'Upper bunk' where id = $1", [bed.id]));
      const [photo] = await db.as(cast[role], (run) =>
        run<{ id: string }>("insert into rentals.unit_media (unit_id, path, caption) values ($1, $2, 'Door') returning id", [unit.id, photoPath()]),
      );
      await db.as(cast[role], (run) => run("update rentals.unit_media set caption = 'Front door' where id = $1", [photo.id]));
      const [after] = await db.as(cast[role], (run) =>
        run<{ updated_by: string }>("update rentals.units set name = 'Renamed' where id = $1 returning updated_by", [unit.id]),
      );
      expect(after.updated_by).toBe(cast[role].id);
    });
  }

  for (const role of ["tenant", "employee", "caretaker"] as const) {
    it(`${role}: cannot add or change a unit, a bed or a photo, even on their own property`, async () => {
      await expect(
        db.as(cast[role], (run) => run("insert into rentals.units (property_id, code, name, type) values ($1, 'zz', 'Sneaked', 'house')", [propertyA])),
      ).rejects.toThrow(/row-level security/);
      await expect(
        db.as(cast[role], (run) => run("insert into rentals.beds (unit_id, code, label) values ($1, 'zz', 'Sneaked')", [roomA])),
      ).rejects.toThrow(/row-level security/);
      await expect(
        db.as(cast[role], (run) => run("insert into rentals.unit_media (unit_id, path) values ($1, $2)", [unitA, photoPath()])),
      ).rejects.toThrow(/row-level security/);
      expect(await db.as(cast[role], (run) => run("update rentals.units set name = 'Hacked' returning id"))).toEqual([]);
      expect(await db.as(cast[role], (run) => run("update rentals.beds set label = 'Hacked' returning id"))).toEqual([]);
      expect(await db.as(cast[role], (run) => run("update rentals.unit_media set caption = 'Hacked' returning id"))).toEqual([]);
      expect(await db.as(cast[role], (run) => run("delete from rentals.unit_media returning id"))).toEqual([]);
    });
  }

  it("the photo's file path cannot be rewritten after upload", async () => {
    await expect(db.as(cast.admin, (run) => run("update rentals.unit_media set path = $2 where id = $1", [photoA, photoPath()]))).rejects.toThrow(/permission denied/);
  });

  it("private columns of a property are for the back office: a tenant reads no property at all", async () => {
    expect(await db.as(cast.tenant, (run) => run("select owner_id, internal_notes from rentals.properties"))).toEqual([]);
    const [mine] = await db.as(cast.caretaker, (run) => run<{ internal_notes: string }>("select internal_notes from rentals.properties where id = $1", [propertyA]));
    expect(mine.internal_notes).toBe("internal A");
    // The caretaker sees which owner id it is, but nothing about the owner.
    expect(await db.as(cast.caretaker, (run) => run("select name from rentals.owners"))).toEqual([]);
  });
});

