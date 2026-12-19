import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { makeListedBed, makeListedUnit, makeProperty, makeReadyUnit } from "../helpers/inventory";

let db: TestDb;
let cast: Cast;
let propertyA: string;
let propertyB: string;
let listed: string;
let unlisted: string;
let bed: { unitId: string; bedId: string };

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  propertyA = await makeProperty(db, "Test Property A");
  propertyB = await makeProperty(db, "Test Property B");
  await db.as(cast.admin, (run) => run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2)", [propertyA, cast.caretaker.id]));
  listed = await makeListedUnit(db, propertyA);
  unlisted = await makeReadyUnit(db, propertyA);
  bed = await makeListedBed(db, propertyA);
});
afterAll(() => db.close());

let serial = 0;
/** A different made-up person each time, so the rate limit and the overlap rule are tested only where meant. */
function person() {
  serial += 1;
  return { name: `Test Person ${serial}`, mobile: `0917 555 ${String(1000 + serial)}`, email: `person${serial}@example.test` };
}

type Contact = { name: string; mobile: string; email: string };

const ask = (actor: Actor, listingId: string, who: Contact, message = "Is parking included?", consent = true) =>
  db.as(actor, (run) =>
    run<{ id: string }>("select rentals.submit_inquiry($1, $2, $3, $4, $5, $6) as id", [listingId, who.name, who.mobile, who.email, message, consent]),
  ).then((rows) => rows[0].id);

const book = (actor: Actor, listingId: string, slotId: string, who: Contact) =>
  db.as(actor, (run) =>
    run<{ id: string }>("select rentals.book_viewing($1, $2, $3, $4, $5, $6, $7) as id", [listingId, slotId, who.name, who.mobile, who.email, "", true]),
  ).then((rows) => rows[0].id);

/** A viewing slot `hours` from now, lasting one hour. */
async function makeSlot(propertyId: string, hours: number, capacity = 1) {
  const [row] = await db.sql.query<{ id: string }>(
    `insert into rentals.viewing_slots (property_id, starts_at, ends_at, capacity)
     values ($1, now() + make_interval(hours => $2), now() + make_interval(hours => $2 + 1), $3) returning id`,
    [propertyId, hours, capacity],
  );
  return row.id;
}

/** An inquiry typed in by staff. */
async function staffInquiry(who: Contact = person(), fields: Record<string, unknown> = {}) {
  const [row] = await db.as(cast.staff, (run) =>
    run<{ id: string }>(
      "insert into rentals.inquiries (name, mobile, email, source, unit_id) values ($1, $2, $3, 'phone', $4) returning id",
      [who.name, who.mobile, who.email, fields.unit_id ?? null],
    ),
  );
  return row.id;
}

const inquiry = async (id: string) =>
  (await db.sql.query<{ status: string; lost_reason: string; profile_id: string | null; unit_id: string | null; bed_id: string | null; source: string; consent_at: string | null }>(
    "select status, lost_reason, profile_id, unit_id, bed_id, source, consent_at from rentals.inquiries where id = $1",
    [id],
  ))[0];

const setStage = (actor: Actor, id: string, status: string, reason = "") =>
  db.as(actor, (run) => run("update rentals.inquiries set status = $2, lost_reason = $3 where id = $1 returning id", [id, status, reason]));

describe("the inquiry form (SPEC §5.6, §7)", () => {
  it("a visitor's question about a listed place is saved as a new inquiry from the website, with their consent", async () => {
    const who = person();
    const id = await ask("anon", listed, who);
    const row = await inquiry(id);
    expect(row).toMatchObject({ status: "new", source: "website", unit_id: listed, bed_id: null, profile_id: null });
    expect(row.consent_at).not.toBeNull();
  });

  it("a question about a bed is linked to the bed, and a signed-in person's inquiry to their login", async () => {
    const id = await ask(cast.tenant, bed.bedId, person());
    expect(await inquiry(id)).toMatchObject({ unit_id: null, bed_id: bed.bedId, profile_id: cast.tenant.id });
  });

  it("rule 4: a question about a place that is not on show is refused, and so is one about a room rented by the bed", async () => {
    await expect(ask("anon", unlisted, person())).rejects.toThrow(/no longer listed/);
    await expect(ask("anon", bed.unitId, person())).rejects.toThrow(/no longer listed/);
    await expect(ask("anon", "00000000-0000-4000-8000-000000000001", person())).rejects.toThrow(/no longer listed/);
  });

  it("is refused without consent to the privacy notice, without a name, without a way to reply, or without a question", async () => {
    const who = person();
    await expect(ask("anon", listed, who, "Is it free?", false)).rejects.toThrow(/privacy notice/);
    await expect(ask("anon", listed, { ...who, name: "  " })).rejects.toThrow(/Enter your name/);
    await expect(ask("anon", listed, { ...who, mobile: "", email: "" })).rejects.toThrow(/mobile number or an email/);
    await expect(ask("anon", listed, { ...who, email: "not-an-email" })).rejects.toThrow(/email address does not look right/);
    await expect(ask("anon", listed, { ...who, mobile: "12" })).rejects.toThrow(/mobile number does not look right/);
    await expect(ask("anon", listed, who, " ")).rejects.toThrow(/Type your question/);
    await expect(ask("anon", listed, who, "x".repeat(2001))).rejects.toThrow(/2,000 characters/);
  });

  it("rate limit: the sixth message in an hour from the same email or the same mobile number is refused", async () => {
    const who = person();
    for (let i = 0; i < 5; i += 1) await ask("anon", listed, who);
    await expect(ask("anon", listed, who)).rejects.toThrow(/several messages in the last hour/);
    // The same mobile written another way, with another email, is the same sender.
    await expect(ask("anon", listed, { name: "Another Name", mobile: `+63 ${who.mobile.slice(1)}`, email: "other@example.test" })).rejects.toThrow(/several messages/);
    // Messages older than an hour no longer count.
    await db.sql.query("update rentals.inquiries set created_at = now() - interval '2 hours' where email = $1", [who.email]);
    await expect(ask("anon", listed, who)).resolves.toBeTypeOf("string");
  });
});

describe("rule 51: the stages of an inquiry", () => {
  it("rule 51: it moves forward through new, contacted, viewing, applied, and never back", async () => {
    const id = await staffInquiry();
    for (const status of ["contacted", "viewing", "applied"]) {
      await setStage(cast.staff, id, status);
      expect((await inquiry(id)).status).toBe(status);
    }
    await expect(setStage(cast.staff, id, "contacted")).rejects.toThrow(/only moves forward/);
    await expect(setStage(cast.staff, id, "new")).rejects.toThrow(/only moves forward/);
  });

  it("rule 51: a stage can be skipped going forward", async () => {
    const id = await staffInquiry();
    await setStage(cast.staff, id, "applied");
    expect((await inquiry(id)).status).toBe("applied");
  });

  it("rule 51: marking it lost needs a reason", async () => {
    const id = await staffInquiry();
    await expect(setStage(cast.staff, id, "lost")).rejects.toThrow(/Give a reason/);
    await expect(setStage(cast.staff, id, "lost", "  ")).rejects.toThrow(/Give a reason/);
    await setStage(cast.staff, id, "lost", "Found another place");
    expect(await inquiry(id)).toMatchObject({ status: "lost", lost_reason: "Found another place" });
  });

  it("rule 51: a lost inquiry reopens as contacted only, and its reason is cleared", async () => {
    const id = await staffInquiry();
    await setStage(cast.staff, id, "lost", "No reply after three calls");
    await expect(setStage(cast.staff, id, "applied")).rejects.toThrow(/reopened as Contacted only/);
    await setStage(cast.staff, id, "contacted");
    expect(await inquiry(id)).toMatchObject({ status: "contacted", lost_reason: "" });
  });

  it("rule 51 and rule 14: nobody marks an inquiry won by hand, not staff, not admin, not the privileged connection without the lease rule", async () => {
    const id = await staffInquiry();
    await setStage(cast.staff, id, "applied");
    for (const actor of [cast.staff, cast.admin, "app_rentals"] as Actor[]) {
      await expect(setStage(actor, id, "won")).rejects.toThrow(/only when its lease is activated/);
    }
    // The lease rule (build step 9) marks the transaction, then sets it.
    await db.as("app_rentals", async (run) => {
      await run("select set_config('rentals.inquiry_rule', 'lease', true)");
      await run("update rentals.inquiries set status = 'won' where id = $1", [id]);
    });
    expect((await inquiry(id)).status).toBe("won");
    await expect(setStage(cast.staff, id, "lost", "Changed their mind")).rejects.toThrow(/was won/);
  });

  it("a new inquiry cannot start as applied, won or lost", async () => {
    for (const status of ["applied", "won", "lost"]) {
      await expect(
        db.as(cast.staff, (run) =>
          run("insert into rentals.inquiries (name, mobile, status) values ('Test Person', '0917 555 0000', $1)", [status]),
        ),
      ).rejects.toThrow(/starts as New, Contacted or Viewing/);
    }
  });

  it("an inquiry is assigned to office staff only", async () => {
    const id = await staffInquiry();
    for (const who of [cast.tenant, cast.employee, cast.caretaker]) {
      await expect(db.as(cast.staff, (run) => run("update rentals.inquiries set assigned_to = $2 where id = $1", [id, who.id]))).rejects.toThrow(/office staff only/);
    }
    await db.as(cast.staff, (run) => run("update rentals.inquiries set assigned_to = $2 where id = $1", [id, cast.admin.id]));
  });

  it("rule 1: an inquiry is about a bed, not about a room rented by the bed", async () => {
    await expect(staffInquiry(person(), { unit_id: bed.unitId })).rejects.toThrow(/rented by the bed/);
  });

  it("needs a mobile number or an email address", async () => {
    await expect(db.as(cast.staff, (run) => run("insert into rentals.inquiries (name) values ('Test Person')"))).rejects.toThrow(/inquiries_contact_check/);
  });
});

describe("rule 51: viewing slots and viewings", () => {
  it("a visitor is shown only the times still to come, with a place left, for the property of a listed place", async () => {
    const future = await makeSlot(propertyA, 30, 2);
    const full = await makeSlot(propertyA, 31, 1);
    const elsewhere = await makeSlot(propertyB, 30, 2);
    const [past] = await db.sql.query<{ id: string }>(
      "insert into rentals.viewing_slots (property_id, starts_at, ends_at) values ($1, now() - interval '3 hours', now() - interval '2 hours') returning id",
      [propertyA],
    );
    await book("anon", listed, full, person());

    const open = await db.as("anon", (run) => run<{ slot_id: string; places_left: number }>("select slot_id, places_left from rentals.open_viewing_slots($1)", [listed]));
    const ids = open.map((row) => row.slot_id);
    expect(ids).toContain(future);
    expect(ids).not.toContain(full);
    expect(ids).not.toContain(elsewhere);
    expect(ids).not.toContain(past.id);
    expect(open.find((row) => row.slot_id === future)?.places_left).toBe(2);
    // The same times are offered for a bed of that property; nothing for a place that is not on show.
    const forBed = await db.as("anon", (run) => run<{ slot_id: string }>("select slot_id from rentals.open_viewing_slots($1)", [bed.bedId]));
    expect(forBed.map((row) => row.slot_id)).toContain(future);
    expect(await db.as("anon", (run) => run("select * from rentals.open_viewing_slots($1)", [unlisted]))).toEqual([]);
  });

  it("booking a viewing makes the inquiry and the viewing together, and the inquiry is at the viewing stage", async () => {
    const slot = await makeSlot(propertyA, 40, 2);
    const who = person();
    const viewingId = await book("anon", listed, slot, who);
    const [row] = await db.sql.query<{ status: string; inquiry_status: string; source: string; unit_id: string }>(
      `select v.status, i.status as inquiry_status, i.source, i.unit_id
       from rentals.viewings v join rentals.inquiries i on i.id = v.inquiry_id where v.id = $1`,
      [viewingId],
    );
    expect(row).toEqual({ status: "booked", inquiry_status: "viewing", source: "website", unit_id: listed });
  });

  it("rule 51: a slot takes no more bookings than its capacity, and a refused booking leaves no inquiry behind", async () => {
    const slot = await makeSlot(propertyA, 50, 2);
    await book("anon", listed, slot, person());
    await book("anon", listed, slot, person());
    const third = person();
    await expect(book("anon", listed, slot, third)).rejects.toThrow(/viewing time is full/);
    expect(await db.sql.query("select 1 from rentals.inquiries where email = $1", [third.email])).toEqual([]);
    // Staff are held to the same capacity.
    const walkIn = await staffInquiry();
    await expect(db.as(cast.staff, (run) => run("insert into rentals.viewings (inquiry_id, slot_id) values ($1, $2)", [walkIn, slot]))).rejects.toThrow(/viewing time is full/);
  });

  it("rule 51: a cancelled viewing gives its place back", async () => {
    const slot = await makeSlot(propertyA, 60, 1);
    const first = await book("anon", listed, slot, person());
    await expect(book("anon", listed, slot, person())).rejects.toThrow(/full/);
    await db.as(cast.staff, (run) => run("update rentals.viewings set status = 'cancelled' where id = $1", [first]));
    await expect(book("anon", listed, slot, person())).resolves.toBeTypeOf("string");
  });

  it("rule 51: a person cannot hold two viewings at the same time, whether matched by email, by mobile or by login", async () => {
    const one = await makeSlot(propertyA, 70, 5);
    const sameTime = await makeSlot(propertyB, 70, 5);
    const later = await makeSlot(propertyA, 80, 5);
    const elsewhere = await makeListedUnit(db, propertyB);

    const who = person();
    await book("anon", listed, one, who);
    // The same slot again.
    await expect(book("anon", listed, one, who)).rejects.toThrow(/already has a viewing at that time/);
    // Another property at the same hour: same email, then same mobile written differently.
    await expect(book("anon", elsewhere, sameTime, { ...who, mobile: "" })).rejects.toThrow(/already has a viewing at that time/);
    await expect(book("anon", elsewhere, sameTime, { name: "Other Name", mobile: `+63${who.mobile.replace(/\D/g, "").slice(1)}`, email: "" })).rejects.toThrow(
      /already has a viewing at that time/,
    );
    // A different time is fine.
    await expect(book("anon", listed, later, who)).resolves.toBeTypeOf("string");

    // By login: the tenant books with one set of details, then with another.
    await book(cast.tenant, listed, one, person());
    await expect(book(cast.tenant, elsewhere, sameTime, person())).rejects.toThrow(/already has a viewing at that time/);
  });

  it("a signed-in person who books twice for the same place keeps one inquiry", async () => {
    const first = await makeSlot(propertyA, 90, 5);
    const second = await makeSlot(propertyA, 95, 5);
    await book(cast.employee, listed, first, person());
    await book(cast.employee, listed, second, person());
    const rows = await db.sql.query("select 1 from rentals.inquiries where profile_id = $1 and unit_id = $2", [cast.employee.id, listed]);
    expect(rows).toHaveLength(1);
  });

  it("a time that has passed, a time of another property, or a place not on show cannot be booked", async () => {
    const [past] = await db.sql.query<{ id: string }>(
      "insert into rentals.viewing_slots (property_id, starts_at, ends_at) values ($1, now() - interval '3 hours', now() - interval '2 hours') returning id",
      [propertyA],
    );
    await expect(book("anon", listed, past.id, person())).rejects.toThrow(/has passed/);
    const other = await makeSlot(propertyB, 100);
    await expect(book("anon", listed, other, person())).rejects.toThrow(/Choose one of the viewing times shown/);
    const mine = await makeSlot(propertyA, 100);
    await expect(book("anon", unlisted, mine, person())).rejects.toThrow(/no longer listed/);
  });

  it("no viewing is booked for an inquiry that was lost", async () => {
    const slot = await makeSlot(propertyA, 110);
    const id = await staffInquiry();
    await setStage(cast.staff, id, "lost", "Not interested");
    await expect(db.as(cast.staff, (run) => run("insert into rentals.viewings (inquiry_id, slot_id) values ($1, $2)", [id, slot]))).rejects.toThrow(/inquiry is closed/);
  });

  it("a slot with people booked keeps its time and cannot shrink below them; an empty one can be removed", async () => {
    const slot = await makeSlot(propertyA, 120, 3);
    await book("anon", listed, slot, person());
    await book("anon", listed, slot, person());
    await expect(db.as(cast.staff, (run) => run("update rentals.viewing_slots set capacity = 1 where id = $1", [slot]))).rejects.toThrow(/already has 2 booked/);
    await expect(db.as(cast.staff, (run) => run("update rentals.viewing_slots set starts_at = starts_at + interval '10 minutes' where id = $1", [slot]))).rejects.toThrow(
      /time and property cannot change/,
    );
    await db.as(cast.staff, (run) => run("update rentals.viewing_slots set capacity = 2 where id = $1", [slot]));
    await expect(db.as(cast.staff, (run) => run("delete from rentals.viewing_slots where id = $1", [slot]))).rejects.toThrow(/foreign key/);
    const empty = await makeSlot(propertyA, 121);
    expect(await db.as(cast.staff, (run) => run("delete from rentals.viewing_slots where id = $1 returning id", [empty]))).toHaveLength(1);
  });

  it("a slot ends after it starts, and only office staff are named to show a place", async () => {
    await expect(
      db.as(cast.staff, (run) => run("insert into rentals.viewing_slots (property_id, starts_at, ends_at) values ($1, now() + interval '2 days', now() + interval '1 day')", [propertyA])),
    ).rejects.toThrow(/viewing_slots_time_check/);
    await expect(
      db.as(cast.staff, (run) =>
        run("insert into rentals.viewing_slots (property_id, starts_at, ends_at, staff_id) values ($1, now() + interval '1 day', now() + interval '25 hours', $2)", [propertyA, cast.caretaker.id]),
      ),
    ).rejects.toThrow(/Only office staff/);
  });

  it("a viewing's outcome is recorded once: a cancelled viewing is not booked again, and a viewing is never moved", async () => {
    const slot = await makeSlot(propertyA, 130, 2);
    const other = await makeSlot(propertyA, 131, 2);
    const id = await book("anon", listed, slot, person());
    await expect(db.as(cast.staff, (run) => run("update rentals.viewings set slot_id = $2 where id = $1", [id, other]))).rejects.toThrow(/permission denied/);
    await expect(db.as("app_rentals", (run) => run("update rentals.viewings set slot_id = $2 where id = $1", [id, other]))).rejects.toThrow(/cannot be moved/);
    await db.as(cast.staff, (run) => run("update rentals.viewings set status = 'no_show' where id = $1", [id]));
    await db.as(cast.staff, (run) => run("update rentals.viewings set status = 'done' where id = $1", [id]));
    await db.as(cast.staff, (run) => run("update rentals.viewings set status = 'cancelled' where id = $1", [id]));
    await expect(db.as(cast.staff, (run) => run("update rentals.viewings set status = 'booked' where id = $1", [id]))).rejects.toThrow(/cannot be booked again/);
  });
});

describe("policies: inquiries, viewing_slots, viewings, per role", () => {
  let ownInquiry: string;
  let ownViewing: string;
  let otherInquiry: string;
  let slot: string;
  let emptySlot: string;
  let tenant: { id: string };

  beforeAll(async () => {
    tenant = { id: await db.createUser("tenant.policies@example.test") };
    slot = await makeSlot(propertyA, 200, 10);
    emptySlot = await makeSlot(propertyA, 210, 10);
    ownViewing = await book(tenant, bed.bedId, slot, person());
    [{ inquiry_id: ownInquiry }] = await db.sql.query<{ inquiry_id: string }>("select inquiry_id from rentals.viewings where id = $1", [ownViewing]);
    otherInquiry = await staffInquiry();
    await db.as(cast.staff, (run) => run("insert into rentals.viewings (inquiry_id, slot_id) values ($1, $2)", [otherInquiry, slot]));
  });

  const count = (actor: Actor, table: string) => db.as(actor, (run) => run<{ n: number }>(`select count(*)::int as n from rentals.${table}`)).then((rows) => rows[0].n);

  it("a visitor has no privilege on any of the three tables", async () => {
    for (const table of ["inquiries", "viewing_slots", "viewings"]) {
      await expect(count("anon", table), table).rejects.toThrow(/permission denied/);
      await expect(db.as("anon", (run) => run(`delete from rentals.${table}`)), table).rejects.toThrow(/permission denied/);
    }
    await expect(db.as("anon", (run) => run("insert into rentals.inquiries (name, mobile) values ('Test Person', '0917 555 0000')"))).rejects.toThrow(/permission denied/);
  });

  it("a tenant reads only the inquiries and viewings sent from their own login, and no slots", async () => {
    const inquiries = await db.as(tenant, (run) => run<{ id: string }>("select id from rentals.inquiries"));
    expect(inquiries.map((row) => row.id)).toEqual([ownInquiry]);
    const viewings = await db.as(tenant, (run) => run<{ id: string }>("select id from rentals.viewings"));
    expect(viewings.map((row) => row.id)).toEqual([ownViewing]);
    expect(await count(tenant, "viewing_slots")).toBe(0);
  });

  it("an employee and a caretaker (even of that property) read nothing of leads", async () => {
    for (const actor of [cast.employee, cast.caretaker]) {
      expect(await count(actor, "viewing_slots")).toBe(0);
      const viewings = await db.as(actor, (run) => run<{ inquiry_id: string }>("select inquiry_id from rentals.viewings"));
      expect(viewings.map((row) => row.inquiry_id)).not.toContain(otherInquiry);
      const inquiries = await db.as(actor, (run) => run<{ id: string; profile_id: string | null }>("select id, profile_id from rentals.inquiries"));
      for (const row of inquiries) expect(row.profile_id).toBe(actor.id);
    }
  });

  it("tenant, employee and caretaker cannot add or change an inquiry, a slot or a viewing", async () => {
    for (const actor of [tenant, cast.tenant, cast.employee, cast.caretaker]) {
      await expect(db.as(actor, (run) => run("insert into rentals.inquiries (name, mobile) values ('Test Person', '0917 555 0000')"))).rejects.toThrow(/row-level security/);
      await expect(
        db.as(actor, (run) => run("insert into rentals.viewing_slots (property_id, starts_at, ends_at) values ($1, now() + interval '1 day', now() + interval '25 hours')", [propertyA])),
      ).rejects.toThrow(/row-level security/);
      await expect(db.as(actor, (run) => run("insert into rentals.viewings (inquiry_id, slot_id) values ($1, $2)", [otherInquiry, emptySlot]))).rejects.toThrow(/row-level security/);
      expect(await db.as(actor, (run) => run("update rentals.inquiries set notes = 'x' returning id"))).toEqual([]);
      expect(await db.as(actor, (run) => run("update rentals.viewing_slots set capacity = 50 returning id"))).toEqual([]);
      expect(await db.as(actor, (run) => run("update rentals.viewings set status = 'cancelled' returning id"))).toEqual([]);
      expect(await db.as(actor, (run) => run("delete from rentals.viewing_slots returning id"))).toEqual([]);
    }
    // A tenant cannot touch even their own inquiry or viewing.
    expect((await inquiry(ownInquiry)).status).toBe("viewing");
  });

  it("staff and admin read all three tables, add inquiries, slots and viewings, and record outcomes", async () => {
    for (const actor of [cast.staff, cast.admin]) {
      expect(await count(actor, "inquiries")).toBeGreaterThan(5);
      expect(await count(actor, "viewing_slots")).toBeGreaterThan(5);
      expect(await count(actor, "viewings")).toBeGreaterThan(5);
      const id = await db.as(actor, (run) => run<{ id: string }>("insert into rentals.inquiries (name, email, source) values ('Test Person', 'walkin@example.test', 'walk_in') returning id"));
      const [made] = await db.sql.query<{ created_by: string }>("select created_by from rentals.inquiries where id = $1", [id[0].id]);
      expect(made.created_by).toBe(actor.id);
      const newSlot = await db.as(actor, (run) =>
        run<{ id: string }>("insert into rentals.viewing_slots (property_id, starts_at, ends_at) values ($1, now() + interval '9 days', now() + interval '217 hours') returning id", [propertyB]),
      );
      const viewing = await db.as(actor, (run) => run<{ id: string }>("insert into rentals.viewings (inquiry_id, slot_id) values ($1, $2) returning id", [id[0].id, newSlot[0].id]));
      expect(await db.as(actor, (run) => run("update rentals.viewings set status = 'done', note = 'Liked it' where id = $1 returning id", [viewing[0].id]))).toHaveLength(1);
    }
  });

  it("nobody deletes an inquiry or a viewing, and staff cannot rewrite who sent an inquiry or their consent", async () => {
    for (const actor of [cast.tenant, cast.staff, cast.admin]) {
      await expect(db.as(actor, (run) => run("delete from rentals.inquiries"))).rejects.toThrow(/permission denied/);
      await expect(db.as(actor, (run) => run("delete from rentals.viewings"))).rejects.toThrow(/permission denied/);
    }
    await expect(db.as(cast.staff, (run) => run("update rentals.inquiries set profile_id = $1", [cast.staff.id]))).rejects.toThrow(/permission denied/);
    await expect(db.as(cast.staff, (run) => run("update rentals.inquiries set consent_at = now()"))).rejects.toThrow(/permission denied/);
    await expect(db.as(cast.staff, (run) => run("insert into rentals.inquiries (name, mobile, profile_id) values ('Test Person', '0917 555 0000', $1)", [cast.tenant.id]))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("the helper functions behind the forms are not callable directly", async () => {
    for (const actor of ["anon", cast.tenant, cast.staff] as Actor[]) {
      await expect(db.as(actor, (run) => run("select * from rentals.listing_target($1)", [listed]))).rejects.toThrow(/permission denied/);
      await expect(db.as(actor, (run) => run("select rentals.inquiry_check_input('a', 'b', 'c', 'd', true)"))).rejects.toThrow(/permission denied/);
    }
  });
});
