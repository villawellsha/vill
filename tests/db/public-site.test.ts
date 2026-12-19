import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { addPhoto, applyStatus, makeBed, makeProperty, makeReadyBedUnit, makeReadyUnit, makeUnit } from "../helpers/inventory";

let db: TestDb;
let cast: Cast;
let ownerId: string;
let north: string; // property with a map point, area "North Side"
let south: string; // property with no map point, area "South Side"
let hidden: string; // property with nothing on show

// Listed
let house: string; // whole, available, ₱12,500, deposit 2, advance 1, fee ₱3,000, bookable
let shop: string; // commercial, on notice from 2031-03-01, ₱40,000
let room: string; // by_bed, published
let bedOpen: string; // available, ₱4,500.50
let bedNotice: string; // on notice from 2031-02-01, ₱4,000
// Not listed
let unpublished: string; // available but not published
let draft: string; // published but still a draft
let bedTaken: string; // published bed, occupied
let bedUnpublished: string; // available bed, not published
let quietRoom: string; // by_bed, NOT published, with a published available bed
let quietBed: string;
let noticeNoDate: string; // published, notice, no date

let housePhoto: string;
let draftPhoto: string;
let bedPhoto: string;

const publish = (table: "units" | "beds", id: string) => db.sql.query(`update rentals.${table} set published = true where id = $1`, [id]);

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  [{ id: ownerId }] = await db.sql.query<{ id: string }>("insert into rentals.owners (name, contact) values ('Test Owner', 'private') returning id");
  north = await makeProperty(db, "Test North Property", {
    owner_id: ownerId, area: "North Side", address: "1 Test Street", latitude: 14.6, longitude: 121.0,
    house_rules: "No smoking.", internal_notes: "Key is with the guard.",
  });
  south = await makeProperty(db, "Test South Property", { area: "South Side", kind: "commercial" });
  hidden = await makeProperty(db, "Test Hidden Property", { area: "Nowhere" });

  house = await makeReadyUnit(db, north, {
    name: "Test House", type: "house", monthly_rent_centavos: 1_250_000, deposit_months: 2, advance_months: 1,
    holding_fee_centavos: 300_000, bookable_online: true, inclusions: "Water\nParking",
  });
  [{ id: housePhoto }] = await db.sql.query<{ id: string }>("select id from rentals.unit_media where unit_id = $1", [house]);
  await applyStatus(db, { unitId: house }, "available");
  await publish("units", house);

  shop = await makeReadyUnit(db, south, { name: "Test Shop", type: "commercial", monthly_rent_centavos: 4_000_000 });
  await applyStatus(db, { unitId: shop }, "notice", { availableFrom: "2031-03-01" });
  await publish("units", shop);

  room = await makeReadyBedUnit(db, north, { name: "Test Shared Room" });
  await publish("units", room);
  bedOpen = await makeBed(db, room, { label: "Lower bunk", monthly_rent_centavos: 450_050, deposit_months: 1 });
  bedPhoto = await addPhoto(db, { bedId: bedOpen });
  await applyStatus(db, { bedId: bedOpen }, "available");
  await publish("beds", bedOpen);
  bedNotice = await makeBed(db, room, { label: "Upper bunk", monthly_rent_centavos: 400_000 });
  await applyStatus(db, { bedId: bedNotice }, "notice", { availableFrom: "2031-02-01" });
  await publish("beds", bedNotice);
  bedTaken = await makeBed(db, room, { label: "Window bed", monthly_rent_centavos: 500_000 });
  await applyStatus(db, { bedId: bedTaken }, "occupied");
  await publish("beds", bedTaken);
  bedUnpublished = await makeBed(db, room, { label: "Door bed", monthly_rent_centavos: 380_000 });
  await applyStatus(db, { bedId: bedUnpublished }, "available");

  unpublished = await makeReadyUnit(db, hidden, { name: "Test Unpublished" });
  await applyStatus(db, { unitId: unpublished }, "available");
  draft = await makeReadyUnit(db, hidden, { name: "Test Draft" });
  [{ id: draftPhoto }] = await db.sql.query<{ id: string }>("select id from rentals.unit_media where unit_id = $1", [draft]);
  await publish("units", draft);
  quietRoom = await makeReadyBedUnit(db, hidden, { name: "Test Quiet Room" });
  quietBed = await makeBed(db, quietRoom, { label: "Only bed", monthly_rent_centavos: 300_000 });
  await applyStatus(db, { bedId: quietBed }, "available");
  await publish("beds", quietBed);
  noticeNoDate = await makeReadyUnit(db, hidden, { name: "Test Notice No Date" });
  await applyStatus(db, { unitId: noticeNoDate }, "notice");
  await publish("units", noticeNoDate);
});
afterAll(() => db.close());

const column = (actor: Actor, sql: string, params: unknown[] = []) =>
  db.as(actor, (run) => run<{ id: string }>(sql, params)).then((rows) => rows.map((row) => row.id).sort());
const sorted = (...values: string[]) => [...values].sort();
const listings = (actor: Actor = "anon") => column(actor, "select listing_id as id from rentals.listings");

describe("rule 4: what the public site shows", () => {
  it("rule 4: a visitor sees a listing only when it is published and available, or on notice with a date", async () => {
    expect(await listings()).toEqual(sorted(house, shop, bedOpen, bedNotice));
  });

  it("rule 4: enforced by Row Level Security on the tables themselves, not only by the view", async () => {
    expect(await column("anon", "select id from rentals.units")).toEqual(sorted(house, shop, room));
    expect(await column("anon", "select id from rentals.beds")).toEqual(sorted(bedOpen, bedNotice));
    expect(await column("anon", "select id from rentals.properties")).toEqual(sorted(north, south));
    for (const id of [unpublished, draft, quietRoom, noticeNoDate]) {
      expect(await column("anon", "select id from rentals.units where id = $1", [id])).toEqual([]);
    }
    for (const id of [bedTaken, bedUnpublished, quietBed]) {
      expect(await column("anon", "select id from rentals.beds where id = $1", [id])).toEqual([]);
    }
  });

  for (const status of ["draft", "reserved", "occupied", "maintenance", "inactive"]) {
    it(`rule 4: a published unit that is ${status} is hidden`, async () => {
      const unitId = await makeReadyUnit(db, north);
      await applyStatus(db, { unitId }, "available");
      await publish("units", unitId);
      expect(await listings()).toContain(unitId);
      await applyStatus(db, { unitId }, status);
      expect(await listings()).not.toContain(unitId);
      expect(await column("anon", "select id from rentals.units where id = $1", [unitId])).toEqual([]);
      await db.sql.query("update rentals.units set published = false where id = $1", [unitId]);
    });
  }

  it("rule 4: on notice shows only with an available-from date", async () => {
    expect(await listings()).toContain(shop);
    expect(await listings()).not.toContain(noticeNoDate);
    const [row] = await db.as("anon", (run) => run("select status, available_from::text from rentals.listings where listing_id = $1", [shop]));
    expect(row).toEqual({ status: "notice", available_from: "2031-03-01" });
  });

  it("rule 4: a status change shows or hides the listing at once (a hold, then its release)", async () => {
    const unitId = await makeReadyUnit(db, north);
    await applyStatus(db, { unitId }, "available");
    await publish("units", unitId);
    expect(await listings()).toContain(unitId);
    const [hold] = await db.as("app_rentals", (run) =>
      run<{ id: string }>("insert into rentals.reservations (unit_id, status) values ($1, 'pending_payment') returning id", [unitId]),
    );
    expect(await listings()).not.toContain(unitId);
    await db.as("app_rentals", (run) => run("update rentals.reservations set status = 'expired' where id = $1", [hold.id]));
    expect(await listings()).toContain(unitId);
    await db.as("app_rentals", (run) => run("insert into rentals.leases (unit_id, status) values ($1, 'active')", [unitId]));
    expect(await listings()).not.toContain(unitId);
  });

  it("rule 4: unpublishing hides it; unpublishing a unit hides its beds", async () => {
    const roomId = await makeReadyBedUnit(db, north);
    const bedId = await makeBed(db, roomId, { monthly_rent_centavos: 300_000 });
    await applyStatus(db, { bedId }, "available");
    await publish("beds", bedId);
    expect(await listings()).not.toContain(bedId); // its unit is not published yet
    await publish("units", roomId);
    expect(await listings()).toContain(bedId);
    expect(await listings()).not.toContain(roomId); // the unit itself is never a listing (rule 1)
    await db.sql.query("update rentals.units set published = false where id = $1", [roomId]);
    expect(await listings()).not.toContain(bedId);
    expect(await column("anon", "select id from rentals.beds where id = $1", [bedId])).toEqual([]);
  });

  it("rule 4: photos are readable only for what is on show", async () => {
    const seen = await column("anon", "select id from rentals.unit_media");
    expect(seen).toContain(housePhoto);
    expect(seen).toContain(bedPhoto);
    expect(seen).not.toContain(draftPhoto);
    const quietPhotos = await column("anon", "select id from rentals.unit_media where unit_id = $1", [quietRoom]);
    expect(quietPhotos).toEqual([]);
  });

  it("rule 4: a property is readable only while it has something on show", async () => {
    expect(await column("anon", "select id from rentals.properties where id = $1", [hidden])).toEqual([]);
  });
});

describe("a visitor reads nothing private", () => {
  it("no owner, no internal notes, no editor ids: those columns are refused outright", async () => {
    for (const sql of [
      "select owner_id from rentals.properties",
      "select internal_notes from rentals.properties",
      "select created_by from rentals.properties",
      "select * from rentals.properties",
      "select code from rentals.units",
      "select updated_by from rentals.units",
      "select * from rentals.units",
      "select * from rentals.beds",
      "select created_by from rentals.unit_media",
    ]) {
      await expect(db.as("anon", (run) => run(sql)), sql).rejects.toThrow(/permission denied/);
    }
  });

  it("the listing view carries no private column either", async () => {
    const [row] = await db.as("anon", (run) => run<Record<string, unknown>>("select * from rentals.listings where listing_id = $1", [house]));
    expect(Object.keys(row).sort()).toEqual([
      "address", "advance_months", "area", "area_slug", "available_from", "bed_id", "books_online", "capacity", "category", "cover_path",
      "deposit_months", "description", "floor_area_sqm", "holding_fee_centavos", "house_rules", "inclusions", "kind", "latitude", "listing_id",
      "longitude", "monthly_rent_centavos", "property_id", "property_name", "status", "title", "unit_id", "unit_type",
    ]);
    expect(JSON.stringify(row)).not.toContain("Key is with the guard");
    expect(JSON.stringify(row)).not.toContain(ownerId);
  });

  it("no other table answers a visitor", async () => {
    for (const table of ["owners", "status_log", "leases", "reservations", "property_staff", "profiles", "audit_log", "notifications", "favorites"]) {
      await expect(db.as("anon", (run) => run(`select * from rentals.${table}`)), table).rejects.toThrow(/permission denied/);
    }
  });

  it("a visitor can write nothing", async () => {
    for (const sql of [
      "insert into rentals.units (property_id, code, name, type) values (gen_random_uuid(), 'x', 'x', 'house')",
      "update rentals.units set name = 'Hacked'",
      "update rentals.units set published = true",
      "delete from rentals.units",
      "update rentals.beds set label = 'Hacked'",
      "delete from rentals.beds",
      "update rentals.properties set name = 'Hacked'",
      "delete from rentals.unit_media",
      "insert into rentals.favorites (unit_id) values (gen_random_uuid())",
    ]) {
      await expect(db.as("anon", (run) => run(sql)), sql).rejects.toThrow(/permission denied/);
    }
    await expect(db.as("anon", (run) => run("select rentals.set_status($1, null, 'inactive', 'because')", [house]))).rejects.toThrow(/permission denied/);
  });

  it("the public pages read as a visitor: a signed-in tenant gets no rows of their own from these tables", async () => {
    for (const role of ["tenant", "employee"] as const) {
      expect(await column(cast[role], "select id from rentals.units")).toEqual([]);
      expect(await column(cast[role], "select id from rentals.beds")).toEqual([]);
      expect(await column(cast[role], "select id from rentals.properties")).toEqual([]);
      await expect(db.as(cast[role], (run) => run("select * from rentals.listings"))).rejects.toThrow(/permission denied/);
    }
  });

  it("staff still read everything in the back office", async () => {
    const all = await column(cast.staff, "select id from rentals.units");
    expect(all).toEqual(expect.arrayContaining([house, shop, room, unpublished, draft, quietRoom, noticeNoDate]));
  });
});

describe("listings and search (SPEC §6.1)", () => {
  type Listing = { listing_id: string; kind: string; category: string; title: string; cover_path: string | null; books_online: boolean; latitude: string | number | null };
  const search = (args: { area?: string; category?: string; min?: number; max?: number; moveIn?: string }) =>
    db
      .as("anon", (run) =>
        run<Listing>("select * from rentals.search_listings($1, $2, $3, $4, $5)", [
          args.area ?? null, args.category ?? null, args.min ?? null, args.max ?? null, args.moveIn ?? null,
        ]),
      )
      .then((rows) => rows.map((row) => row.listing_id));

  it("a listing is a unit rented whole or a bed; a bed carries its unit's name and description", async () => {
    const rows = await db.as("anon", (run) => run<Listing & { description: string }>("select * from rentals.listings order by title"));
    const byId = Object.fromEntries(rows.map((row) => [row.listing_id, row]));
    expect(byId[house]).toMatchObject({ kind: "unit", category: "house", title: "Test House", books_online: true });
    expect(byId[shop]).toMatchObject({ kind: "unit", category: "commercial", books_online: false, latitude: null });
    expect(byId[bedOpen]).toMatchObject({ kind: "bed", category: "bed", title: "Test Shared Room · Lower bunk", description: "A shared room for tests." });
    expect(byId[house].cover_path).toMatch(/photos\//);
    expect(byId[bedNotice].cover_path).toMatch(/photos\//); // falls back to its unit's photo
  });

  it("with no filter, everything on show, cheapest first", async () => {
    expect(await search({})).toEqual([bedNotice, bedOpen, house, shop]);
  });

  it("by area", async () => {
    expect(await search({ area: "north-side" })).toEqual([bedNotice, bedOpen, house]);
    expect(await search({ area: "south-side" })).toEqual([shop]);
    expect(await search({ area: "nowhere" })).toEqual([]);
  });

  it("by type: house, commercial, bed", async () => {
    expect(await search({ category: "house" })).toEqual([house]);
    expect(await search({ category: "commercial" })).toEqual([shop]);
    expect(await search({ category: "bed" })).toEqual([bedNotice, bedOpen]);
  });

  it("by price range, in centavos, both ends included", async () => {
    expect(await search({ min: 450_050, max: 1_250_000 })).toEqual([bedOpen, house]);
    expect(await search({ max: 400_000 })).toEqual([bedNotice]);
    expect(await search({ min: 4_000_001 })).toEqual([]);
  });

  it("by move-in date: available now always matches; on notice matches from its date", async () => {
    expect(await search({ moveIn: "2031-01-15" })).toEqual([bedOpen, house]);
    expect(await search({ moveIn: "2031-02-01" })).toEqual([bedNotice, bedOpen, house]);
    expect(await search({ moveIn: "2031-03-01" })).toEqual([bedNotice, bedOpen, house, shop]);
  });

  it("filters combine", async () => {
    expect(await search({ area: "north-side", category: "bed", max: 420_000, moveIn: "2031-06-01" })).toEqual([bedNotice]);
  });

  it("areas with something on show, with their counts", async () => {
    const areas = await db.as("anon", (run) => run("select area, area_slug, listing_count from rentals.listing_areas order by area"));
    expect(areas).toEqual([
      { area: "North Side", area_slug: "north-side", listing_count: 3 },
      { area: "South Side", area_slug: "south-side", listing_count: 1 },
    ]);
  });

  it("rule 42 (flag only; booking is a later step): bookable online needs available, the mark, and a fee above zero", async () => {
    const rows = await db.as("anon", (run) => run<{ listing_id: string; books_online: boolean }>("select listing_id, books_online from rentals.listings"));
    expect(Object.fromEntries(rows.map((row) => [row.listing_id, row.books_online]))).toEqual({
      [house]: true, [shop]: false, [bedOpen]: false, [bedNotice]: false,
    });
  });
});

describe("rule 44: the move-in cost breakdown, with hand-worked figures", () => {
  const breakdown = (rent: number | null, deposit: number, advance: number, fee: number) =>
    db.sql
      .query<{ cost: Record<string, number> | null }>("select rentals.move_in_cost_breakdown($1, $2, $3, $4) as cost", [rent, deposit, advance, fee])
      .then((rows) => rows[0].cost);

  it("rule 44: rent ₱12,500, 2 months deposit, 1 month advance, ₱3,000 holding fee", async () => {
    // deposit  2 × 12,500.00 = 25,000.00
    // advance  1 × 12,500.00 = 12,500.00
    // first rent             = 12,500.00
    // total                  = 50,000.00
    // less holding fee 3,000 → 47,000.00 due at move-in
    expect(await breakdown(1_250_000, 2, 1, 300_000)).toEqual({
      monthly_rent_centavos: 1_250_000,
      deposit_months: 2,
      advance_months: 1,
      holding_fee_centavos: 300_000,
      deposit_centavos: 2_500_000,
      advance_centavos: 1_250_000,
      first_rent_centavos: 1_250_000,
      total_centavos: 5_000_000,
      due_at_move_in_centavos: 4_700_000,
    });
  });

  it("rule 44: a bed at ₱4,500.50 with 1 month deposit, no advance, no fee: nothing is rounded", async () => {
    // deposit 4,500.50 + first rent 4,500.50 = 9,001.00
    expect(await breakdown(450_050, 1, 0, 0)).toMatchObject({
      deposit_centavos: 450_050, advance_centavos: 0, first_rent_centavos: 450_050, total_centavos: 900_100, due_at_move_in_centavos: 900_100,
    });
  });

  it("rule 44: no deposit and no advance leaves the first rent; a fee equal to the rent leaves the rest", async () => {
    expect(await breakdown(800_000, 0, 0, 0)).toMatchObject({ total_centavos: 800_000, due_at_move_in_centavos: 800_000 });
    // 3 × 8,000 + 2 × 8,000 + 8,000 = 48,000; less 8,000 = 40,000
    expect(await breakdown(800_000, 3, 2, 800_000)).toMatchObject({ total_centavos: 4_800_000, due_at_move_in_centavos: 4_000_000 });
  });

  it("rule 44: large amounts stay exact (₱1,234,567.89 × 24 + 24 + 1)", async () => {
    // 123,456,789 × 49 = 6,049,382,661 centavos
    expect(await breakdown(123_456_789, 24, 24, 0)).toMatchObject({ total_centavos: 6_049_382_661 });
  });

  it("rule 44: with no rent, or a fee above the rent, there is no breakdown rather than a wrong one", async () => {
    expect(await breakdown(null, 1, 1, 0)).toBeNull();
    expect(await breakdown(100_000, 1, 1, 100_001)).toBeNull();
    expect(await breakdown(100_000, -1, 1, 0)).toBeNull();
  });

  it("rule 44: for a listing, it is computed from the terms stored on the unit or bed", async () => {
    const cost = (actor: Actor, unitId: string | null, bedId: string | null) =>
      db.as(actor, (run) => run<{ cost: Record<string, number> | null }>("select rentals.move_in_cost($1, $2) as cost", [unitId, bedId])).then((rows) => rows[0].cost);
    expect(await cost("anon", house, null)).toMatchObject({ total_centavos: 5_000_000, holding_fee_centavos: 300_000, due_at_move_in_centavos: 4_700_000 });
    expect(await cost("anon", null, bedOpen)).toMatchObject({ total_centavos: 900_100 });
    // Rule 4 applies: a visitor gets nothing for what is not on show.
    expect(await cost("anon", unpublished, null)).toBeNull();
    expect(await cost("anon", null, bedTaken)).toBeNull();
    // A unit rented by the bed has no cost of its own (rule 1).
    expect(await cost("anon", room, null)).toBeNull();
    expect(await cost("anon", house, bedOpen)).toBeNull();
    // Staff get it for any unit, for later steps (draft lease, checkout).
    expect(await cost(cast.staff, unpublished, null)).toMatchObject({ first_rent_centavos: 1_000_000 });
    expect(await cost("app_rentals", null, bedTaken)).toMatchObject({ first_rent_centavos: 500_000 });
  });

  it("rule 11 and rule 44: a change of rent shows in the breakdown at once", async () => {
    const unitId = await makeUnit(db, north, { monthly_rent_centavos: 1_000_000, deposit_months: 1 });
    const read = () => db.as(cast.staff, (run) => run<{ cost: { total_centavos: number } }>("select rentals.move_in_cost($1, null) as cost", [unitId])).then((rows) => rows[0].cost.total_centavos);
    expect(await read()).toBe(2_000_000);
    await db.as(cast.staff, (run) => run("update rentals.units set monthly_rent_centavos = 1100000 where id = $1", [unitId]));
    expect(await read()).toBe(2_200_000);
  });
});

describe("favorites: policies", () => {
  const mine = (actor: Actor) => db.as(actor, (run) => run<{ unit_id: string | null; bed_id: string | null }>("select unit_id, bed_id from rentals.favorites order by created_at"));

  for (const role of ["tenant", "employee", "caretaker", "staff", "admin"] as const) {
    it(`${role}: saves and removes their own favorites, and reads only their own`, async () => {
      const [made] = await db.as(cast[role], (run) =>
        run<{ profile_id: string }>("insert into rentals.favorites (unit_id) values ($1) returning profile_id", [house]),
      );
      expect(made.profile_id).toBe(cast[role].id);
      await db.as(cast[role], (run) => run("insert into rentals.favorites (bed_id) values ($1)", [bedOpen]));
      expect(await mine(cast[role])).toEqual([{ unit_id: house, bed_id: null }, { unit_id: null, bed_id: bedOpen }]);
      await expect(db.as(cast[role], (run) => run("insert into rentals.favorites (unit_id) values ($1)", [house]))).rejects.toThrow(/favorites_profile_unit_unique/);
      const gone = await db.as(cast[role], (run) => run("delete from rentals.favorites where bed_id = $1 returning id", [bedOpen]));
      expect(gone).toHaveLength(1);
      expect(await mine(cast[role])).toEqual([{ unit_id: house, bed_id: null }]);
    });
  }

  it("nobody reads or removes another person's favorites, staff and admin included", async () => {
    const other = { id: await db.createUser("other.tenant@example.test") };
    await db.as(other, (run) => run("insert into rentals.favorites (unit_id) values ($1)", [shop]));
    for (const role of ["tenant", "staff", "admin"] as const) {
      const rows = await mine(cast[role]);
      expect(rows.some((row) => row.unit_id === shop)).toBe(false);
      expect(await db.as(cast[role], (run) => run("delete from rentals.favorites where unit_id = $1 returning id", [shop]))).toEqual([]);
    }
    expect(await mine(other)).toEqual([{ unit_id: shop, bed_id: null }]);
  });

  it("a favorite cannot be saved in someone else's name, or edited", async () => {
    await expect(
      db.as(cast.tenant, (run) => run("insert into rentals.favorites (profile_id, unit_id) values ($1, $2)", [cast.admin.id, shop])),
    ).rejects.toThrow(/permission denied/);
    await expect(db.as(cast.tenant, (run) => run("update rentals.favorites set unit_id = $1", [shop]))).rejects.toThrow(/permission denied/);
  });

  it("a visitor has no favorites", async () => {
    await expect(db.as("anon", (run) => run("select id from rentals.favorites"))).rejects.toThrow(/permission denied/);
  });

  it("a favorite is one unit or one bed", async () => {
    await expect(db.as(cast.tenant, (run) => run("insert into rentals.favorites (unit_id, bed_id) values ($1, $2)", [shop, bedNotice]))).rejects.toThrow(/favorites_one_target/);
  });
});
