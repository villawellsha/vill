import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expireHolds } from "@/lib/bookings/jobs";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { makeListedBed, makeListedUnit, makeProperty, makeReadyUnit } from "../helpers/inventory";
import { fakeEmail } from "../helpers/people";

let db: TestDb;
let cast: Cast;
let property: string;
let other: Actor & { id: string };

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  property = await makeProperty(db, "Test Property A");
  await db.as(cast.admin, (run) => run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2)", [property, cast.caretaker.id]));
  other = { id: await db.createUser("other.applicant@example.test") };
});
afterAll(() => db.close());

const MOVE_IN = "current_date + 14";

const apply = (actor: Actor, listingId: string, options: { moveIn?: string; occupants?: number; idPath?: string | null; consent?: boolean; months?: number | null } = {}) =>
  db.as(actor, (run) =>
    run<{ id: string }>(
      `select rentals.submit_application($1, ${options.moveIn ?? MOVE_IN}, $2, $3, $4, $5, $6) as id`,
      [listingId, options.months ?? 12, options.occupants ?? 1, "Test Employer", options.idPath ?? null, options.consent ?? true],
    ),
  ).then((rows) => rows[0].id);

const call = (actor: Actor, text: string, params: unknown[] = []) => db.as(actor, (run) => run<Record<string, string>>(text, params));

const hold = (applicationId: string, days: number | null = null, actor: Actor = cast.staff) =>
  call(actor, "select rentals.place_hold($1, $2, $3) as id", [applicationId, days, ""]).then((rows) => rows[0].id);

const application = async (id: string) =>
  (await db.sql.query<{ status: string; decision_note: string; decided_by: string | null; inquiry_id: string | null; id_file_path: string | null; consent_at: string | null; unit_id: string | null; bed_id: string | null }>(
    "select status, decision_note, decided_by, inquiry_id, id_file_path, consent_at, unit_id, bed_id from rentals.applications where id = $1",
    [id],
  ))[0];

const reservation = async (id: string) =>
  (await db.sql.query<{ status: string; source: string; fee_centavos: string; closed_reason: string; applicant_id: string; application_id: string; held_days: number }>(
    "select status, source, fee_centavos::text, closed_reason, applicant_id, application_id, round(extract(epoch from (hold_until - created_at)) / 86400)::int as held_days from rentals.reservations where id = $1",
    [id],
  ))[0];

const unitState = async (id: string) =>
  (await db.sql.query<{ status: string; published: boolean }>("select status, published from rentals.units where id = $1", [id]))[0];
const bedStatus = async (id: string) => (await db.sql.query<{ status: string }>("select status from rentals.beds where id = $1", [id]))[0].status;

const events = async (reservationId: string) =>
  (await db.sql.query<{ event: string }>("select event from rentals.booking_events where reservation_id = $1 order by created_at, event", [reservationId])).map((row) => row.event);

describe("applying (SPEC §5.6)", () => {
  it("a signed-in person applies for a listed place; the application is submitted with their consent", async () => {
    const unit = await makeListedUnit(db, property);
    const id = await apply(cast.tenant, unit);
    const row = await application(id);
    expect(row).toMatchObject({ status: "submitted", unit_id: unit, bed_id: null, id_file_path: null });
    expect(row.consent_at).not.toBeNull();
  });

  it("a visitor who is not signed in cannot apply, and nobody applies without agreeing to the privacy notice", async () => {
    const unit = await makeListedUnit(db, property);
    await expect(apply("anon", unit)).rejects.toThrow(/permission denied/);
    await expect(apply(cast.tenant, unit, { consent: false })).rejects.toThrow(/privacy notice/);
  });

  it("rule 4: a place that is not on show cannot be applied for, nor a room rented by the bed as a whole", async () => {
    const hidden = await makeReadyUnit(db, property);
    const bed = await makeListedBed(db, property);
    await expect(apply(cast.tenant, hidden)).rejects.toThrow(/no longer listed/);
    await expect(apply(cast.tenant, bed.unitId)).rejects.toThrow(/no longer listed/);
    const id = await apply(cast.tenant, bed.bedId);
    expect(await application(id)).toMatchObject({ unit_id: null, bed_id: bed.bedId });
  });

  it("refuses a move-in date in the past or more than a year away, and a number of people out of range", async () => {
    const unit = await makeListedUnit(db, property);
    await expect(apply(cast.tenant, unit, { moveIn: "current_date - 1" })).rejects.toThrow(/from today on/);
    await expect(apply(cast.tenant, unit, { moveIn: "current_date + 400" })).rejects.toThrow(/within the next year/);
    await expect(apply(cast.tenant, unit, { occupants: 0 })).rejects.toThrow(/how many people/);
    await expect(apply(cast.tenant, unit, { months: 500 })).rejects.toThrow(/months/);
  });

  it("rule 13: a person has at most one open application per unit or bed; another person may still apply", async () => {
    const unit = await makeListedUnit(db, property);
    const bed = await makeListedBed(db, property);
    const first = await apply(cast.tenant, unit);
    await apply(cast.tenant, bed.bedId);
    await expect(apply(cast.tenant, unit)).rejects.toThrow(/already have an open application/);
    await expect(apply(cast.tenant, bed.bedId)).rejects.toThrow(/already have an open application/);
    await apply(other, unit);
    // The index is what holds the rule, whatever the function checks.
    await expect(
      db.sql.query("insert into rentals.applications (applicant_id, unit_id, desired_move_in, consent_at) values ($1, $2, current_date, now())", [cast.tenant.id, unit]),
    ).rejects.toThrow(/applications_one_open_per_unit/);
    // Once it is no longer open, the person can apply again.
    await call(cast.tenant, "select rentals.withdraw_application($1)", [first]);
    await apply(cast.tenant, unit);
  });

  it("the ID file must be in the applicant's own folder of the private bucket", async () => {
    const unit = await makeListedUnit(db, property);
    const own = `${cast.tenant.id}/ids/${randomUUID()}.pdf`;
    await expect(apply(cast.tenant, unit, { idPath: `${other.id}/ids/${randomUUID()}.pdf` })).rejects.toThrow(/ID file/);
    await expect(apply(cast.tenant, unit, { idPath: `${cast.tenant.id}/contracts/${randomUUID()}.pdf` })).rejects.toThrow(/ID file/);
    const id = await apply(cast.tenant, unit, { idPath: own });
    expect((await application(id)).id_file_path).toBe(own);
    const next = `${cast.tenant.id}/ids/${randomUUID()}.jpg`;
    await call(cast.tenant, "select rentals.attach_application_id($1, $2)", [id, next]);
    expect((await application(id)).id_file_path).toBe(next);
    await expect(call(other, "select rentals.attach_application_id($1, $2)", [id, `${other.id}/ids/${randomUUID()}.jpg`])).rejects.toThrow(/not open/);
  });

  it("rule 51: applying moves the person's open inquiry about the same place to `applied` and links the two", async () => {
    const unit = await makeListedUnit(db, property);
    const [{ id: inquiryId }] = await call(cast.tenant, "select rentals.submit_inquiry($1, $2, $3, $4, $5, $6) as id", [unit, "Test Person", "0917 555 0101", "tenant@example.test", "Is it free in June?", true]);
    const id = await apply(cast.tenant, unit);
    expect((await application(id)).inquiry_id).toBe(inquiryId);
    expect((await db.sql.query<{ status: string }>("select status from rentals.inquiries where id = $1", [inquiryId]))[0].status).toBe("applied");
  });
});

describe("reviewing (rules 13, 48)", () => {
  it("only office staff put an application under review, approve it or decline it", async () => {
    const unit = await makeListedUnit(db, property);
    const id = await apply(cast.tenant, unit);
    for (const actor of [cast.tenant, cast.employee, cast.caretaker]) {
      await expect(call(actor, "select rentals.start_application_review($1)", [id])).rejects.toThrow(/Only office staff/);
      await expect(call(actor, "select rentals.approve_application($1, $2)", [id, ""])).rejects.toThrow(/Only office staff/);
      await expect(call(actor, "select rentals.decline_application($1, $2)", [id, "No reason"])).rejects.toThrow(/Only office staff/);
      await expect(call(actor, "select rentals.place_hold($1, $2, $3)", [id, 3, ""])).rejects.toThrow(/Only office staff/);
    }
    await expect(call("anon", "select rentals.approve_application($1, $2)", [id, ""])).rejects.toThrow(/permission denied/);
    await call(cast.staff, "select rentals.start_application_review($1)", [id]);
    expect((await application(id)).status).toBe("under_review");
    await call(cast.admin, "select rentals.approve_application($1, $2)", [id, "Complete papers"]);
    expect(await application(id)).toMatchObject({ status: "approved", decision_note: "Complete papers", decided_by: cast.admin.id });
  });

  it("rule 48: declining needs a reason, and a decided application is not decided again", async () => {
    const unit = await makeListedUnit(db, property);
    const id = await apply(cast.tenant, unit);
    await expect(call(cast.staff, "select rentals.decline_application($1, $2)", [id, " "])).rejects.toThrow(/Give a reason/);
    await call(cast.staff, "select rentals.decline_application($1, $2)", [id, "Did not meet the requirements"]);
    expect(await application(id)).toMatchObject({ status: "declined", decision_note: "Did not meet the requirements", decided_by: cast.staff.id });
    await expect(call(cast.staff, "select rentals.approve_application($1, $2)", [id, ""])).rejects.toThrow(/Only an open application/);
    await expect(call(cast.staff, "select rentals.decline_application($1, $2)", [id, "Again"])).rejects.toThrow(/Only an open application/);
    await expect(call(cast.tenant, "select rentals.withdraw_application($1)", [id])).rejects.toThrow(/Only an open application/);
  });

  it("an applicant withdraws only their own open application", async () => {
    const unit = await makeListedUnit(db, property);
    const id = await apply(cast.tenant, unit);
    await expect(call(other, "select rentals.withdraw_application($1)", [id])).rejects.toThrow(/could not be found/);
    await call(cast.tenant, "select rentals.withdraw_application($1)", [id]);
    expect((await application(id)).status).toBe("withdrawn");
  });
});

describe("staff holds (rules 3, 7, 8, 13, 48)", () => {
  it("rule 3: a staff hold is an active reservation with no fee; the place becomes reserved and leaves the public site", async () => {
    const unit = await makeListedUnit(db, property);
    const id = await apply(cast.tenant, unit);
    const reservationId = await hold(id, 5);
    expect(await reservation(reservationId)).toMatchObject({ status: "active", source: "staff", fee_centavos: "0", applicant_id: cast.tenant.id, application_id: id, held_days: 5 });
    expect(await unitState(unit)).toMatchObject({ status: "reserved" });
    const listed = await db.as("anon", (run) => run("select listing_id from rentals.listings where listing_id = $1", [unit]));
    expect(listed).toEqual([]);
    expect(await events(reservationId)).toEqual(["created"]);
  });

  it("a hold with no length given lasts the number of days in settings", async () => {
    const unit = await makeListedUnit(db, property);
    const [{ days }] = await db.sql.query<{ days: number }>("select (value #>> '{}')::int as days from rentals.settings where key = 'hold_days'");
    const reservationId = await hold(await apply(cast.tenant, unit));
    expect((await reservation(reservationId)).held_days).toBe(days);
    await expect(hold(await apply(other, await makeListedUnit(db, property)), 91)).rejects.toThrow(/1 to 90 days/);
  });

  it("rule 7: a place has one live hold at a time, by the function and by the index", async () => {
    const unit = await makeListedUnit(db, property);
    const first = await apply(cast.tenant, unit);
    const second = await apply(other, unit);
    await hold(first);
    await expect(hold(second)).rejects.toThrow(/already held/);
    await expect(db.sql.query("insert into rentals.reservations (unit_id, status) values ($1, 'active')", [unit])).rejects.toThrow(/reservations_one_live_per_unit|unique/);
  });

  it("a place that is not available is not held, and a closed application gets no hold", async () => {
    const unit = await makeListedUnit(db, property);
    const id = await apply(cast.tenant, unit);
    const declined = await apply(other, unit);
    await call(cast.staff, "select rentals.decline_application($1, $2)", [declined, "Incomplete papers"]);
    await expect(hold(declined)).rejects.toThrow(/open or approved/);
    await call(cast.admin, "select rentals.set_status($1, $2, $3, $4)", [unit, null, "maintenance", "Repainting"]).catch(async () => {
      await db.sql.query("select rentals.status_apply($1, null, 'maintenance', 'system', 'test fixture', null)", [unit]);
    });
    await expect(hold(id)).rejects.toThrow(/not available/);
  });

  it("rules 8 and 48: staff cancel or decline a hold with a reason; the place is available again and the history says why", async () => {
    const unit = await makeListedUnit(db, property);
    const bed = await makeListedBed(db, property);
    const a = await hold(await apply(cast.tenant, unit));
    const b = await hold(await apply(cast.tenant, bed.bedId));
    expect(await bedStatus(bed.bedId)).toBe("reserved");
    await expect(call(cast.staff, "select rentals.end_reservation($1, $2, $3)", [a, "cancelled", ""])).rejects.toThrow(/Give a reason/);
    await expect(call(cast.staff, "select rentals.end_reservation($1, $2, $3)", [a, "expired", "Not allowed by hand"])).rejects.toThrow(/cancelled or declined/);
    await call(cast.staff, "select rentals.end_reservation($1, $2, $3)", [a, "cancelled", "The applicant asked by phone"]);
    await call(cast.admin, "select rentals.end_reservation($1, $2, $3)", [b, "declined", "Papers were not valid"]);
    expect(await reservation(a)).toMatchObject({ status: "cancelled", closed_reason: "The applicant asked by phone" });
    expect(await reservation(b)).toMatchObject({ status: "declined", closed_reason: "Papers were not valid" });
    expect((await unitState(unit)).status).toBe("available");
    expect(await bedStatus(bed.bedId)).toBe("available");
    expect(await events(a)).toEqual(["created", "cancelled"]);
    expect(await events(b)).toEqual(["created", "declined"]);
    await expect(call(cast.staff, "select rentals.end_reservation($1, $2, $3)", [a, "cancelled", "Twice"])).rejects.toThrow(/already ended/);
  });

  it("the applicant may cancel their own hold, not decline it, and not someone else's", async () => {
    const unit = await makeListedUnit(db, property);
    const reservationId = await hold(await apply(cast.tenant, unit));
    await expect(call(other, "select rentals.end_reservation($1, $2, $3)", [reservationId, "cancelled", ""])).rejects.toThrow(/could not be found/);
    await expect(call(cast.caretaker, "select rentals.end_reservation($1, $2, $3)", [reservationId, "cancelled", "x y z"])).rejects.toThrow(/could not be found/);
    await expect(call(cast.tenant, "select rentals.end_reservation($1, $2, $3)", [reservationId, "declined", ""])).rejects.toThrow(/Only office staff/);
    await call(cast.tenant, "select rentals.end_reservation($1, $2, $3)", [reservationId, "cancelled", ""]);
    expect((await reservation(reservationId)).status).toBe("cancelled");
    expect((await unitState(unit)).status).toBe("available");
  });

  it("a reservation with no applicant on record is not anyone's to cancel but office staff's", async () => {
    const unit = await makeListedUnit(db, property);
    const [{ id }] = await db.as("app_rentals", (run) => run<{ id: string }>("insert into rentals.reservations (unit_id, status) values ($1, 'active') returning id", [unit]));
    for (const actor of [cast.tenant, other, cast.caretaker, cast.employee]) {
      await expect(call(actor, "select rentals.end_reservation($1, $2, $3)", [id, "cancelled", "Not mine"])).rejects.toThrow(/could not be found/);
    }
    expect((await unitState(unit)).status).toBe("reserved");
    await call(cast.staff, "select rentals.end_reservation($1, $2, $3)", [id, "cancelled", "Made by mistake"]);
    expect((await unitState(unit)).status).toBe("available");
  });

  it("rule 13: declining an application releases its hold; withdrawing it does too", async () => {
    const unit = await makeListedUnit(db, property);
    const bed = await makeListedBed(db, property);
    const declined = await apply(cast.tenant, unit);
    const withdrawn = await apply(cast.tenant, bed.bedId);
    const a = await hold(declined);
    const b = await hold(withdrawn);
    await call(cast.staff, "select rentals.decline_application($1, $2)", [declined, "Another applicant was chosen"]);
    await call(cast.tenant, "select rentals.withdraw_application($1)", [withdrawn]);
    expect(await reservation(a)).toMatchObject({ status: "declined", closed_reason: "Another applicant was chosen" });
    expect((await reservation(b)).status).toBe("cancelled");
    expect((await unitState(unit)).status).toBe("available");
    expect(await bedStatus(bed.bedId)).toBe("available");
  });

  it("an approved application keeps its hold, and can be given one", async () => {
    const unit = await makeListedUnit(db, property);
    const id = await apply(cast.tenant, unit);
    await call(cast.staff, "select rentals.approve_application($1, $2)", [id, ""]);
    const reservationId = await hold(id, 2);
    expect((await reservation(reservationId)).status).toBe("active");
    expect((await unitState(unit)).status).toBe("reserved");
  });

  it("nobody writes a reservation's fields directly, and its history cannot be changed", async () => {
    const unit = await makeListedUnit(db, property);
    const reservationId = await hold(await apply(cast.tenant, unit));
    for (const actor of [cast.tenant, cast.staff, cast.admin]) {
      await expect(call(actor, "update rentals.reservations set hold_until = now() + interval '1 year' where id = $1", [reservationId])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "insert into rentals.booking_events (reservation_id, event) values ($1, 'note')", [reservationId])).rejects.toThrow(/permission denied/);
    }
    await expect(db.sql.query("update rentals.booking_events set note = 'changed' where reservation_id = $1", [reservationId])).rejects.toThrow();
    await expect(db.sql.query("delete from rentals.booking_events where reservation_id = $1", [reservationId])).rejects.toThrow();
  });
});

describe("the expiry job (rules 50, 8)", () => {
  // Holds left by the tests above are cleared first, so the counts below are exact.
  beforeAll(async () => {
    await db.as("app_rentals", (run) => run("select * from rentals.expire_holds(now() + interval '120 days')"));
  });

  it("rule 50: a hold past its `hold until` time expires and the place is available again; a hold still running is left alone", async () => {
    const due = await makeListedUnit(db, property);
    const running = await makeListedUnit(db, property);
    const a = await hold(await apply(cast.tenant, due), 1);
    const b = await hold(await apply(cast.tenant, running), 3);
    const { provider, sent } = fakeEmail();
    const twoDaysOn = new Date(Date.now() + 2 * 86_400_000);
    expect(await expireHolds(db.sql, twoDaysOn, { email: provider })).toBe(1);
    expect(await reservation(a)).toMatchObject({ status: "expired", closed_reason: "The hold ran out" });
    expect((await reservation(b)).status).toBe("active");
    expect((await unitState(due)).status).toBe("available");
    expect((await unitState(running)).status).toBe("reserved");
    expect(await events(a)).toEqual(["created", "expired"]);

    const told = await db.sql.query<{ user_id: string }>("select user_id from rentals.notifications where dedupe_key = $1", [`reservation:${a}:expired`]);
    expect(told.map((row) => row.user_id).sort()).toEqual([cast.tenant.id, cast.staff.id, cast.admin.id].sort());
    expect(sent.length).toBe(3);

    // Safe to run twice: nothing more expires and nobody is told again.
    expect(await expireHolds(db.sql, twoDaysOn, { email: provider })).toBe(0);
    expect(sent.length).toBe(3);
    expect((await db.sql.query("select 1 from rentals.notifications where dedupe_key = $1", [`reservation:${a}:expired`])).length).toBe(3);
  });

  it("with email not set up the job still expires holds and records that no email went out", async () => {
    const unit = await makeListedUnit(db, property);
    const reservationId = await hold(await apply(other, unit), 1);
    const { provider, sent } = fakeEmail({ configured: false });
    expect(await expireHolds(db.sql, new Date(Date.now() + 2 * 86_400_000), { email: provider })).toBe(1);
    expect(sent).toEqual([]);
    const rows = await db.sql.query<{ email_status: string }>("select email_status from rentals.notifications where dedupe_key = $1 and user_id = $2", [`reservation:${reservationId}:expired`, other.id]);
    expect(rows).toEqual([{ email_status: "not_configured" }]);
  });

  it("only the server's own role runs the expiry", async () => {
    for (const actor of ["anon", cast.tenant, cast.staff, cast.admin] as Actor[]) {
      await expect(call(actor, "select * from rentals.expire_holds(now())")).rejects.toThrow(/permission denied/);
    }
  });
});

describe("policies: applications, reservations, booking_events (SPEC §4)", () => {
  let unit: string;
  let applicationId: string;
  let reservationId: string;
  let applicant: { id: string };

  beforeAll(async () => {
    applicant = { id: await db.createUser("applicant.policies@example.test") };
    unit = await makeListedUnit(db, property);
    applicationId = await apply(applicant, unit);
    reservationId = await hold(applicationId);
  });

  const count = async (actor: Actor, table: string, column: string, id: string) =>
    (await call(actor, `select count(*)::int as n from rentals.${table} where ${column} = $1`, [id]))[0].n as unknown as number;

  it("the applicant reads their own application, reservation and its history", async () => {
    expect(await count(applicant, "applications", "id", applicationId)).toBe(1);
    expect(await count(applicant, "reservations", "id", reservationId)).toBe(1);
    expect(await count(applicant, "booking_events", "reservation_id", reservationId)).toBe(1);
  });

  it("staff and admin read all three", async () => {
    for (const actor of [cast.staff, cast.admin]) {
      expect(await count(actor, "applications", "id", applicationId)).toBe(1);
      expect(await count(actor, "reservations", "id", reservationId)).toBe(1);
      expect(await count(actor, "booking_events", "reservation_id", reservationId)).toBe(1);
    }
  });

  it("another tenant, an employee and a caretaker (even of that property) read none of them", async () => {
    for (const actor of [other, cast.employee, cast.caretaker]) {
      expect(await count(actor, "applications", "id", applicationId)).toBe(0);
      expect(await count(actor, "reservations", "id", reservationId)).toBe(0);
      expect(await count(actor, "booking_events", "reservation_id", reservationId)).toBe(0);
    }
  });

  it("a visitor who is not signed in has no access at all", async () => {
    for (const table of ["applications", "reservations", "booking_events"]) {
      await expect(call("anon", `select count(*) from rentals.${table}`)).rejects.toThrow(/permission denied/);
    }
  });

  it("no role inserts, updates or deletes an application or a reservation directly", async () => {
    for (const actor of [applicant, cast.caretaker, cast.staff, cast.admin]) {
      await expect(
        call(actor, "insert into rentals.applications (applicant_id, unit_id, desired_move_in, consent_at) values ($1, $2, current_date, now())", [applicant.id, unit]),
      ).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.applications set status = 'approved' where id = $1", [applicationId])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.applications where id = $1", [applicationId])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "insert into rentals.reservations (unit_id, status) values ($1, 'active')", [unit])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.reservations set status = 'cancelled' where id = $1", [reservationId])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.reservations where id = $1", [reservationId])).rejects.toThrow(/permission denied/);
    }
  });

  it("the name of a place is given to staff and to the person it concerns, and to nobody else", async () => {
    const title = (actor: Actor) => call(actor, "select rentals.place_title($1, null) as title", [unit]).then((rows) => rows[0].title);
    expect(await title(applicant)).toMatch(/Test Property A/);
    expect(await title(cast.staff)).toMatch(/Test Property A/);
    expect(await title(other)).toBeNull();
    expect(await title(cast.caretaker)).toBeNull();
    await expect(title("anon")).rejects.toThrow(/permission denied/);
  });
});
