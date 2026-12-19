import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expireHolds } from "@/lib/bookings/jobs";
import { sendBookingRefunds } from "@/lib/bookings/refunds";
import { expireUnpaidOrders } from "@/lib/payments/jobs";
import { retryPendingRefunds } from "@/lib/payments/refunds";
import { handleWebhook } from "@/lib/payments/webhook";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { fakeGateway } from "../helpers/fake-gateway";
import { makeProperty } from "../helpers/inventory";
import { leasing } from "../helpers/leasing";
import { fakeEmail } from "../helpers/people";

/**
 * Build step 13: online booking. Rules 34, 35, 42-50 of SPEC §5.5 and §5.6.
 *
 * The bed used throughout (made up for the tests):
 *   rent ₱4,000.00 (400,000), one month deposit, one month advance,
 *   holding fee ₱1,500.00 (150,000).
 * The policy used throughout (made up for the tests):
 *   14 days or more before move-in  100%
 *   7 to 13 days                     50%
 *   fewer than 7 days                 0%
 */

let db: TestDb;
let cast: Cast;
let kit: ReturnType<typeof leasing>;
let property: string;
let otherProperty: string;
let otherCaretaker: { id: string };
let serial = 0;

const FEE = 150_000;
const TIERS = [
  { min_days: 14, refund_percent: 100 },
  { min_days: 7, refund_percent: 50 },
  { min_days: 0, refund_percent: 0 },
];
const CODE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  property = await makeProperty(db, "Test Property A");
  otherProperty = await makeProperty(db, "Test Property B");
  otherCaretaker = { id: await db.createUser("caretaker.b@example.test", { role: "caretaker" }) };
  await db.as(cast.admin, (run) => run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2), ($3, $4)", [property, cast.caretaker.id, otherProperty, otherCaretaker.id]));
  kit = leasing(db, cast, property);
});
afterAll(() => db.close());

type Out = { result: string; order_id?: string; payment_id?: string; refund_id?: string; booking_code?: string; reservation_id?: string };

const one = async <T>(text: string, params: unknown[] = []) => (await db.sql.query<T>(text, params))[0];
const count = async (text: string, params: unknown[] = []) => (await one<{ n: number }>(`select count(*)::int as n from ${text}`, params)).n;

/** A listed bed that rule 42 lets a visitor book online. */
const bookableBed = async (fields: Record<string, unknown> = {}) =>
  (await kit.bedForRent({ bookable_online: true, holding_fee_centavos: FEE, deposit_months: 1, advance_months: 1, ...fields })).bedId;

/** The Manila date `days` from today, as the database sees it. */
const day = async (days: number) => (await one<{ d: string }>("select (rentals.manila_today() + $1::int)::text as d", [days])).d;

const savePolicy = (actor: Actor, tiers: unknown, options: { id?: string | null; name?: string; active?: boolean } = {}) =>
  kit.call(actor, "select rentals.save_cancellation_policy($1, $2, $3::jsonb, $4) as id", [options.id ?? null, options.name ?? "Test policy", JSON.stringify(tiers), options.active ?? true]).then((rows) => rows[0].id);

/** Starts a booking checkout; the server then stores the gateway's reference. Returns the order and its reservation. */
async function book(who: Actor, listingId: string, options: { days?: number; fee?: number; attach?: boolean } = {}) {
  const [row] = await kit.call(who, "select rentals.start_booking($1, $2, 6, 1, 'Test Employer', null, true, $3) as id", [listingId, await day(options.days ?? 30), options.fee ?? FEE]);
  if (options.attach ?? true) await kit.call("app_rentals", "select rentals.order_attach_checkout($1, 'fake', $2, $3)", [row.id, `cs_${row.id}`, `https://pay.example.test/${row.id}`]);
  const { reservation_id: reservationId } = await one<{ reservation_id: string }>("select reservation_id from rentals.orders where id = $1", [row.id]);
  return { orderId: row.id, reservationId };
}

/** A verified "paid" event, as the server hands it to the database after checking the signature. */
async function paid(orderId: string, amount = FEE, options: { eventId?: string; paymentId?: string; paidAt?: string } = {}) {
  serial += 1;
  const [row] = await kit.call<{ out: Out }>("app_rentals", "select rentals.webhook_record('fake', $1, 'payment.paid', $2::jsonb) as out", [
    options.eventId ?? `evt_book_${serial}`,
    JSON.stringify({ order_reference: `cs_${orderId}`, gateway_payment_id: options.paymentId ?? `pay_book_${serial}`, amount_centavos: amount, ...(options.paidAt ? { paid_at: options.paidAt } : {}) }),
  ]);
  return row.out;
}

/** A person with a paid, active booking on a new bed. */
async function activeBooking(options: { days?: number } = {}) {
  const person = await kit.person();
  const bed = await bookableBed();
  const made = await book(person, bed, options);
  const out = await paid(made.orderId);
  return { ...made, person, bed, paymentId: out.payment_id as string, code: out.booking_code as string };
}

type Booking = {
  status: string; source: string; fee: number; booking_code: string | null; hold_days: number | null; closed_reason: string;
  desired_move_in: string | null; checked_in_at: string | null; application_id: string; policy_snapshot: { name: string; tiers: typeof TIERS } | null; cost_snapshot: Record<string, number> | null;
};
const booking = (id: string) =>
  one<Booking>(
    `select status, source, fee_centavos::int as fee, booking_code, round(extract(epoch from (hold_until - now())) / 86400)::int as hold_days, closed_reason,
            desired_move_in::text, checked_in_at, application_id, policy_snapshot, cost_snapshot
     from rentals.reservations where id = $1`,
    [id],
  );
const bedStatus = async (id: string) => (await one<{ status: string }>("select status from rentals.beds where id = $1", [id])).status;
const orderStatus = async (id: string) => (await one<{ status: string }>("select status from rentals.orders where id = $1", [id])).status;
const refundsOf = (reservationId: string) =>
  db.sql.query<{ id: string; amount: number; status: string; channel: string; automatic: boolean; reason: string }>(
    `select r.id, r.amount_centavos::int as amount, r.status, r.channel, r.automatic, r.reason
     from rentals.refunds r join rentals.payments p on p.id = r.payment_id where p.reservation_id = $1 order by r.created_at, r.id`,
    [reservationId],
  );
const events = async (reservationId: string) =>
  (await db.sql.query<{ event: string }>("select event from rentals.booking_events where reservation_id = $1 order by created_at, id", [reservationId])).map((row) => row.event);

describe("rule 42: with no cancellation policy in force, nothing is booked online", () => {
  it("start_booking refuses and says to apply instead; nothing is reserved", async () => {
    const bed = await bookableBed();
    const person = await kit.person();
    await expect(book(person, bed)).rejects.toThrow(/Online booking is not available right now\. You can apply/);
    expect(await bedStatus(bed)).toBe("available");
    expect(await count("rentals.orders where payer_id = $1", [person.id])).toBe(0);
    expect(await count("rentals.cancellation_policies")).toBe(0);
  });
});

describe("online booking", () => {
  let policyId: string;
  beforeAll(async () => {
    policyId = await savePolicy(cast.admin, TIERS);
  });

  describe("policies: cancellation_policies, per role (rule 47)", () => {
    it("only an admin saves a policy; staff, caretaker, employee, tenant and visitors are refused", async () => {
      for (const actor of [cast.staff, cast.caretaker, cast.employee, cast.tenant] as Actor[]) {
        await expect(savePolicy(actor, TIERS)).rejects.toThrow(/Only an admin/);
      }
      await expect(savePolicy("anon", TIERS)).rejects.toThrow(/permission denied/);
    });

    it("nobody writes the table directly, whatever their role", async () => {
      for (const actor of ["anon", cast.tenant, cast.employee, cast.caretaker, cast.staff, cast.admin] as Actor[]) {
        await expect(kit.call(actor, "insert into rentals.cancellation_policies (name, tiers) values ('x', $1::jsonb)", [JSON.stringify(TIERS)])).rejects.toThrow(/permission denied/);
        await expect(kit.call(actor, "update rentals.cancellation_policies set active = false")).rejects.toThrow(/permission denied/);
        await expect(kit.call(actor, "delete from rentals.cancellation_policies")).rejects.toThrow(/permission denied/);
      }
    });

    it("everyone reads the policy in force; only staff and admin read one that is not", async () => {
      const draft = await savePolicy(cast.admin, [{ min_days: 0, refund_percent: 100 }], { name: "Draft policy", active: false });
      const seen = async (actor: Actor) => (await kit.call(actor, "select name from rentals.cancellation_policies order by name")).map((row) => row.name);
      for (const actor of ["anon", cast.tenant, cast.employee, cast.caretaker] as Actor[]) expect(await seen(actor)).toEqual(["Test policy"]);
      for (const actor of [cast.staff, cast.admin] as Actor[]) expect(await seen(actor)).toEqual(["Draft policy", "Test policy"]);
      expect(await count("rentals.cancellation_policies where id = $1 and not active", [draft])).toBe(1);
    });

    it("one policy is in force at a time: putting another in force switches the first off, and the change is audited", async () => {
      const second = await savePolicy(cast.admin, [{ min_days: 0, refund_percent: 10 }], { name: "Second policy", active: true });
      expect(await db.sql.query("select name from rentals.cancellation_policies where active")).toEqual([{ name: "Second policy" }]);
      await savePolicy(cast.admin, TIERS, { id: policyId, active: true });
      expect(await db.sql.query("select name from rentals.cancellation_policies where active")).toEqual([{ name: "Test policy" }]);
      expect(await count("rentals.audit_log where action = 'cancellation_policy.saved' and record_id = $1", [second])).toBe(1);
    });

    it("refuses tiers that do not cover every case or are not whole numbers in range", async () => {
      const bad = [
        [],
        [{ min_days: 7, refund_percent: 50 }], // no line for 0 days
        [{ min_days: 0, refund_percent: 101 }],
        [{ min_days: 0, refund_percent: 50 }, { min_days: 0, refund_percent: 20 }],
        [{ min_days: 0.5, refund_percent: 50 }],
        [{ min_days: 0, refund_percent: "50" }],
        [{ min_days: 400, refund_percent: 50 }, { min_days: 0, refund_percent: 0 }],
        { min_days: 0, refund_percent: 50 },
      ];
      for (const tiers of bad) await expect(savePolicy(cast.admin, tiers, { active: false }), JSON.stringify(tiers)).rejects.toThrow(/Each line needs whole days/);
    });

    it("the percent for a number of days is the tier with the most days not above it (worked by hand)", async () => {
      const percent = async (days: number) => (await one<{ p: number }>("select rentals.policy_refund_percent($1::jsonb, $2) as p", [JSON.stringify(TIERS), days])).p;
      expect(await Promise.all([30, 14, 13, 7, 6, 0, -3].map(percent))).toEqual([100, 100, 50, 50, 0, 0, 0]);
    });
  });

  describe("rule 42: what can be booked online", () => {
    it("a bed that is not marked bookable, has no fee, or is not available is refused; the visitor applies instead", async () => {
      const person = await kit.person();
      const notMarked = await bookableBed({ bookable_online: false });
      const noFee = await bookableBed({ holding_fee_centavos: 0 });
      await expect(book(person, notMarked)).rejects.toThrow(/cannot be booked online\. You can apply/);
      await expect(book(person, noFee, { fee: 0 })).rejects.toThrow(/cannot be booked online\. You can apply/);
      // Applying still works, with no payment.
      await expect(kit.applyFor(person, notMarked)).resolves.toBeTruthy();

      const unpublished = await bookableBed();
      await db.sql.query("update rentals.beds set published = false where id = $1", [unpublished]);
      await expect(book(person, unpublished)).rejects.toThrow(/no longer listed/);

      const taken = await bookableBed();
      await book(await kit.person(), taken);
      await expect(book(person, taken)).rejects.toThrow(/no longer listed/);
      expect(await count("rentals.orders where payer_id = $1", [person.id])).toBe(0);
    });

    it("a visitor who is not signed in cannot start a booking", async () => {
      const bed = await bookableBed();
      await expect(book("anon", bed)).rejects.toThrow(/permission denied/);
    });

    it("a whole unit is booked the same way", async () => {
      const unit = await kit.unitForRent({ bookable_online: true, holding_fee_centavos: 300_000 });
      const made = await book(await kit.person(), unit, { fee: 300_000 });
      expect(await one("select status from rentals.units where id = $1", [unit])).toEqual({ status: "reserved" });
      expect((await booking(made.reservationId)).fee).toBe(300_000);
    });
  });

  describe("rules 43 and 44: starting checkout", () => {
    it("rule 43: makes a pending_payment reservation and sets the bed reserved at once; the listing is gone", async () => {
      const bed = await bookableBed();
      const person = await kit.person();
      const made = await book(person, bed);
      expect(await booking(made.reservationId)).toMatchObject({ status: "pending_payment", source: "online", fee: FEE, booking_code: null, hold_days: null });
      expect(await bedStatus(bed)).toBe("reserved");
      expect(await kit.call("anon", "select listing_id from rentals.listings where listing_id = $1", [bed])).toEqual([]);
      expect(await events(made.reservationId)).toEqual(["created"]);
      // The application the booking is made on (rule 13).
      expect(await one("select status, applicant_id from rentals.applications where id = $1", [(await booking(made.reservationId)).application_id])).toEqual({ status: "submitted", applicant_id: person.id });
    });

    it("concurrency: two checkouts for the same bed; exactly one succeeds, and the index of rule 7 backs it", async () => {
      const bed = await bookableBed();
      const [a, b] = [await kit.person(), await kit.person()];
      // The test database has one connection, so the two arrive one after the other; on the hosted database the
      // second waits on the bed's row lock (rentals.status_locked) and then sees `reserved`, which is this same path.
      const results: string[] = [];
      for (const who of [a, b]) {
        results.push(await book(who, bed).then(() => "booked", (error: Error) => error.message));
      }
      expect(results.filter((result) => result === "booked")).toHaveLength(1);
      expect(results.filter((result) => /no longer listed|cannot be booked now/.test(result))).toHaveLength(1);
      expect(await count("rentals.reservations where bed_id = $1 and status in ('pending_payment', 'active')", [bed])).toBe(1);
      expect(await count("rentals.orders o join rentals.reservations r on r.id = o.reservation_id where r.bed_id = $1", [bed])).toBe(1);
      // Even a write that skipped the function cannot make a second live reservation.
      await expect(db.sql.query("insert into rentals.reservations (bed_id, status, source) values ($1, 'pending_payment', 'online')", [bed])).rejects.toThrow();
    });

    it("rule 44 and rule 28: the order is for the fee read from the bed, and the breakdown is saved as shown (worked by hand)", async () => {
      const bed = await bookableBed();
      const person = await kit.person();
      const shown = (await kit.call<{ cost: Record<string, number> }>("anon", "select rentals.move_in_cost(null, $1) as cost", [bed]))[0].cost;
      const made = await book(person, bed);
      expect(await one("select total_centavos::int as total, purpose, payer_id, status from rentals.orders where id = $1", [made.orderId])).toEqual({
        total: 150_000, purpose: "holding_fee", payer_id: person.id, status: "pending",
      });
      const items = await db.sql.query<{ description: string; amount: number }>("select description, amount_centavos::int as amount from rentals.order_items where order_id = $1", [made.orderId]);
      expect(items).toHaveLength(1);
      expect(items[0].amount).toBe(150_000);
      expect(items[0].description).toMatch(/^Holding fee: /);
      // deposit 400,000 + advance 400,000 + first rent 400,000 = 1,200,000; less the fee 150,000 = 1,050,000 left at move-in.
      const saved = (await booking(made.reservationId)).cost_snapshot;
      expect(saved).toEqual(shown);
      expect(saved).toMatchObject({ holding_fee_centavos: 150_000, deposit_centavos: 400_000, advance_centavos: 400_000, first_rent_centavos: 400_000, total_centavos: 1_200_000, due_at_move_in_centavos: 1_050_000 });
    });

    it("rule 44: when the fee changed after the page was shown, nothing is charged and the person is told to reload", async () => {
      const bed = await bookableBed();
      const person = await kit.person();
      await db.sql.query("update rentals.beds set holding_fee_centavos = 200000 where id = $1", [bed]);
      await expect(book(person, bed, { fee: FEE })).rejects.toThrow(/holding fee for this place has changed/);
      expect(await bedStatus(bed)).toBe("available");
      // The browser cannot choose the amount: the only money argument is the one that is compared.
      const args = await one<{ args: string }>("select pg_get_function_identity_arguments('rentals.start_booking(uuid, date, integer, integer, text, text, boolean, bigint)'::regprocedure) as args");
      expect(args.args).toContain("p_expected_fee_centavos bigint");
      const made = await book(person, bed, { fee: 200_000 });
      expect(await one("select total_centavos::int as total from rentals.orders where id = $1", [made.orderId])).toEqual({ total: 200_000 });
    });

    it("one unpaid booking per person at a time, and an open application for the place is reused (rule 13)", async () => {
      const person = await kit.person();
      const first = await bookableBed();
      const second = await bookableBed();
      const applicationId = await kit.applyFor(person, first);
      const made = await book(person, first);
      expect((await booking(made.reservationId)).application_id).toBe(applicationId);
      expect(await count("rentals.applications where applicant_id = $1", [person.id])).toBe(1);
      await expect(book(person, second)).rejects.toThrow(/booking waiting for payment/);
      expect(await bedStatus(second)).toBe("available");
    });
  });

  describe("rules 45 and 46: the confirmed fee activates the booking", () => {
    it("rule 45: the reservation becomes active, a code is issued, the hold runs for the 3 days of settings, and a receipt is made", async () => {
      const bed = await bookableBed();
      const person = await kit.person();
      const made = await book(person, bed);
      const out = await paid(made.orderId);
      expect(out.result).toBe("paid");
      const row = await booking(made.reservationId);
      expect(row).toMatchObject({ status: "active", hold_days: 3 });
      expect(row.booking_code).toMatch(CODE);
      expect(out.booking_code).toBe(row.booking_code);
      expect(await orderStatus(made.orderId)).toBe("paid");
      expect(await bedStatus(bed)).toBe("reserved");
      expect(await events(made.reservationId)).toEqual(["created", "activated"]);
      expect(await one("select status, amount_centavos::int as amount, applied_centavos::int as applied, lease_id, reservation_id from rentals.payments where id = $1", [out.payment_id])).toEqual({
        status: "confirmed", amount: 150_000, applied: 0, lease_id: null, reservation_id: made.reservationId,
      });
      const receipt = await one<{ lines: { description: string; amount_centavos: number }[] }>("select lines from rentals.receipts where payment_id = $1", [out.payment_id]);
      expect(receipt.lines).toHaveLength(1);
      expect(receipt.lines[0].amount_centavos).toBe(150_000);
      expect(receipt.lines[0].description).toMatch(/^Holding fee: /);
      expect(await db.sql.query("select type, amount_centavos::int as amount, direction from rentals.ledger_entries where payment_id = $1", [out.payment_id])).toEqual([{ type: "payment", amount: 150_000, direction: "in" }]);
    });

    it("the hold length follows the setting", async () => {
      await db.as(cast.admin, (run) => run("select rentals.set_settings($1::jsonb)", [JSON.stringify({ hold_days: 5 })]));
      const made = await activeBooking();
      expect((await booking(made.reservationId)).hold_days).toBe(5);
      await db.as(cast.admin, (run) => run("select rentals.set_settings($1::jsonb)", [JSON.stringify({ hold_days: 3 })]));
    });

    it("rule 31: the same paid event delivered three times activates once and counts one payment", async () => {
      const made = await book(await kit.person(), await bookableBed());
      const first = await paid(made.orderId, FEE, { eventId: "evt_book_same", paymentId: "pay_book_same" });
      const code = (await booking(made.reservationId)).booking_code;
      const second = await paid(made.orderId, FEE, { eventId: "evt_book_same", paymentId: "pay_book_same" });
      const third = await paid(made.orderId, FEE, { eventId: "evt_book_same", paymentId: "pay_book_same" });
      expect([first.result, second.result, third.result]).toEqual(["paid", "duplicate", "duplicate"]);
      expect(await count("rentals.payments where reservation_id = $1", [made.reservationId])).toBe(1);
      expect((await booking(made.reservationId)).booking_code).toBe(code);
      expect(await events(made.reservationId)).toEqual(["created", "activated"]);
    });

    it("rule 37: a holding fee is never part-paid; an amount that is not the fee records nothing", async () => {
      const bed = await bookableBed();
      const made = await book(await kit.person(), bed);
      expect((await paid(made.orderId, 100_000)).result).toBe("amount_mismatch");
      expect((await booking(made.reservationId)).status).toBe("pending_payment");
      expect(await count("rentals.payments where reservation_id = $1", [made.reservationId])).toBe(0);
    });

    it("rule 46: codes are unique, eight characters, and never use 0, O, 1, I or L; a code never changes", async () => {
      const codes = (await db.sql.query<{ code: string }>("select rentals.booking_code_new() as code from generate_series(1, 300)")).map((row) => row.code);
      expect(new Set(codes).size).toBe(300);
      for (const code of codes) expect(code).toMatch(CODE);
      expect(codes.join("")).not.toMatch(/[01OIL]/);
      const made = await activeBooking();
      await expect(db.sql.query("update rentals.reservations set booking_code = 'ABCDEFGH' where id = $1", [made.reservationId])).rejects.toThrow(/never changes/);
      await expect(db.sql.query("insert into rentals.reservations (bed_id, status, source, booking_code) values ($1, 'expired', 'online', $2)", [made.bed, made.code])).rejects.toThrow(/reservations_booking_code_unique/);
      await expect(db.sql.query("insert into rentals.reservations (bed_id, status, source, booking_code) values ($1, 'expired', 'online', 'ABCDEFG0')", [made.bed])).rejects.toThrow(/reservations_booking_code_check/);
    });

    it("a staff hold with no fee gets a code too, so its tenant can be checked in by code", async () => {
      const person = await kit.person();
      const unit = await kit.unitForRent();
      const applicationId = await kit.applyFor(person, unit);
      const [hold] = await kit.call(cast.staff, "select rentals.place_hold($1, 2, '') as id", [applicationId]);
      expect((await booking(hold.id)).booking_code).toMatch(CODE);
    });
  });

  describe("rules 29 and 43: a checkout left unpaid", () => {
    it("expires with its reservation; the bed is available again and nothing was charged; a second run changes nothing", async () => {
      // Checkouts earlier tests left open are closed first, so this run has exactly one to expire.
      await kit.call("app_rentals", "select * from rentals.expire_unpaid_orders(now() + interval '1 day')");
      const bed = await bookableBed();
      const person = await kit.person();
      const made = await book(person, bed);
      const fake = fakeGateway();
      const { provider, sent } = fakeEmail();
      const later = new Date(Date.now() + 31 * 60_000);
      expect(await expireUnpaidOrders(db.sql, later, fake.gateway, { email: provider })).toBe(1);
      expect(await orderStatus(made.orderId)).toBe("expired");
      expect(await booking(made.reservationId)).toMatchObject({ status: "expired", closed_reason: "The holding fee was not paid in time", booking_code: null });
      expect(await bedStatus(bed)).toBe("available");
      expect(await kit.call("anon", "select listing_id from rentals.listings where listing_id = $1", [bed])).toHaveLength(1);
      expect(await count("rentals.payments where reservation_id = $1", [made.reservationId])).toBe(0);
      expect(await refundsOf(made.reservationId)).toEqual([]);
      expect(fake.expired).toEqual([`cs_${made.orderId}`]);
      expect(sent).toHaveLength(1);
      expect(await events(made.reservationId)).toEqual(["created", "expired"]);

      expect(await expireUnpaidOrders(db.sql, later, fake.gateway, { email: provider })).toBe(0);
      expect(sent).toHaveLength(1);
      expect(await events(made.reservationId)).toEqual(["created", "expired"]);
      // The person can book again.
      await expect(book(person, bed)).resolves.toBeTruthy();
    });

    it("opening a listing or a checkout expires what is due (SPEC §12.1): anyone may ask, and it only does what is already due", async () => {
      const bed = await bookableBed();
      const made = await book(await kit.person(), bed);
      await kit.call("anon", "select rentals.expire_stale()");
      expect((await booking(made.reservationId)).status).toBe("pending_payment");
      await db.pg.exec("alter table rentals.orders disable trigger orders_guard");
      await db.sql.query("update rentals.orders set expires_at = now() - interval '1 minute' where id = $1", [made.orderId]);
      await db.pg.exec("alter table rentals.orders enable trigger orders_guard");
      await kit.call("anon", "select rentals.expire_stale()");
      expect((await booking(made.reservationId)).status).toBe("expired");
      expect(await bedStatus(bed)).toBe("available");
    });

    it("a fee paid after the checkout expired is returned in full and does not revive the booking", async () => {
      const bed = await bookableBed();
      const made = await book(await kit.person(), bed);
      await kit.call("app_rentals", "select * from rentals.expire_unpaid_orders(now() + interval '31 minutes')");
      const out = await paid(made.orderId);
      expect(out.result).toBe("late_refunded");
      expect((await booking(made.reservationId)).status).toBe("expired");
      expect(await bedStatus(bed)).toBe("available");
      expect(await refundsOf(made.reservationId)).toMatchObject([{ amount: 150_000, status: "pending", channel: "gateway", automatic: true }]);
    });

    it("a fee paid past the order's time, before any job has run, is returned in full and the bed is freed there and then", async () => {
      const bed = await bookableBed();
      const made = await book(await kit.person(), bed);
      const tooLate = new Date(Date.now() + 45 * 60_000).toISOString();
      const out = await paid(made.orderId, FEE, { paidAt: tooLate });
      expect(out.result).toBe("late_refunded");
      expect(await orderStatus(made.orderId)).toBe("expired");
      expect(await booking(made.reservationId)).toMatchObject({ status: "expired", booking_code: null });
      expect(await bedStatus(bed)).toBe("available");
      // One refund, for all of it: 150,000. Not a second one from the reservation ending.
      expect(await refundsOf(made.reservationId)).toMatchObject([{ amount: 150_000, status: "pending", automatic: true }]);
    });

    it("the payer cancels the checkout: the booking is cancelled with it and the bed is free (rule 8)", async () => {
      const bed = await bookableBed();
      const person = await kit.person();
      const made = await book(person, bed);
      await expect(kit.call(await kit.person(), "select rentals.cancel_order($1)", [made.orderId])).rejects.toThrow(/could not be found/);
      await kit.call(person, "select rentals.cancel_order($1)", [made.orderId]);
      expect(await orderStatus(made.orderId)).toBe("cancelled");
      expect((await booking(made.reservationId)).status).toBe("cancelled");
      expect(await bedStatus(bed)).toBe("available");
    });

    it("cancelling the booking closes its checkout, so a payment that still arrives is returned in full", async () => {
      const bed = await bookableBed();
      const person = await kit.person();
      const made = await book(person, bed);
      await kit.call(person, "select rentals.end_reservation($1, 'cancelled', '')", [made.reservationId]);
      expect(await orderStatus(made.orderId)).toBe("cancelled");
      expect(await bedStatus(bed)).toBe("available");
      expect((await paid(made.orderId)).result).toBe("late_refunded");
      expect((await booking(made.reservationId)).status).toBe("cancelled");
    });
  });

  describe("rules 34, 47, 48, 50: ending a paid booking opens the refund due", () => {
    it("rule 47: the reservation keeps the policy as it was; a later change does not reach it (worked by hand)", async () => {
      // Move-in in 10 days: the 7-to-13-days tier, 50%.
      const made = await activeBooking({ days: 10 });
      expect((await booking(made.reservationId)).policy_snapshot).toMatchObject({ name: "Test policy", tiers: TIERS });
      // The admin now makes the policy return nothing at all.
      await savePolicy(cast.admin, [{ min_days: 0, refund_percent: 0 }], { id: policyId, name: "Test policy", active: true });
      const [preview] = await kit.call<{ out: Record<string, number> }>(made.person, "select rentals.reservation_refund_preview($1) as out", [made.reservationId]);
      // 150,000 × 50% = 75,000.
      expect(preview.out).toEqual({ paid_centavos: 150_000, refund_percent: 50, refund_centavos: 75_000, days_before_move_in: 10 });
      await kit.call(made.person, "select rentals.end_reservation($1, 'cancelled', '')", [made.reservationId]);
      expect(await refundsOf(made.reservationId)).toMatchObject([{ amount: 75_000, status: "pending", channel: "gateway", automatic: true }]);
      expect(await bedStatus(made.bed)).toBe("available");
      await savePolicy(cast.admin, TIERS, { id: policyId, active: true });
    });

    it("rule 34: the tenant cancels 20 days before move-in and gets all of it; 3 days before, nothing (worked by hand)", async () => {
      const early = await activeBooking({ days: 20 });
      await kit.call(early.person, "select rentals.end_reservation($1, 'cancelled', '')", [early.reservationId]);
      // 20 days: the 14-days-or-more tier, 100% of 150,000.
      expect(await refundsOf(early.reservationId)).toMatchObject([{ amount: 150_000, automatic: true, reason: expect.stringContaining("100%") }]);

      const late = await activeBooking({ days: 3 });
      await kit.call(late.person, "select rentals.end_reservation($1, 'cancelled', '')", [late.reservationId]);
      // 3 days: the 0-days tier, 0%. No refund row is made for nothing.
      expect(await refundsOf(late.reservationId)).toEqual([]);
      expect((await booking(late.reservationId)).status).toBe("cancelled");
    });

    it("rule 34: staff cancelling follows the policy; rule 48: staff declining is always a full refund", async () => {
      const cancelled = await activeBooking({ days: 3 });
      await expect(kit.call(cast.staff, "select rentals.end_reservation($1, 'cancelled', '')", [cancelled.reservationId])).rejects.toThrow(/Give a reason/);
      await kit.call(cast.staff, "select rentals.end_reservation($1, 'cancelled', 'Tenant asked by phone')", [cancelled.reservationId]);
      expect(await refundsOf(cancelled.reservationId)).toEqual([]);

      const declined = await activeBooking({ days: 3 });
      await kit.call(cast.staff, "select rentals.end_reservation($1, 'declined', 'The room is being repaired')", [declined.reservationId]);
      expect(await refundsOf(declined.reservationId)).toMatchObject([{ amount: 150_000, status: "pending", automatic: true, reason: "Booking declined: holding fee returned in full" }]);
      expect(await bedStatus(declined.bed)).toBe("available");
      expect(await booking(declined.reservationId)).toMatchObject({ status: "declined", closed_reason: "The room is being repaired" });
    });

    it("rule 48: declining the application of a paid booking refunds in full; withdrawing it follows the policy", async () => {
      const declined = await activeBooking({ days: 3 });
      await kit.call(cast.staff, "select rentals.decline_application($1, 'Requirements not met')", [(await booking(declined.reservationId)).application_id]);
      expect((await booking(declined.reservationId)).status).toBe("declined");
      expect(await refundsOf(declined.reservationId)).toMatchObject([{ amount: 150_000 }]);

      const withdrawn = await activeBooking({ days: 8 });
      await kit.call(withdrawn.person, "select rentals.withdraw_application($1)", [(await booking(withdrawn.reservationId)).application_id]);
      expect((await booking(withdrawn.reservationId)).status).toBe("cancelled");
      // 8 days: 50% of 150,000 = 75,000.
      expect(await refundsOf(withdrawn.reservationId)).toMatchObject([{ amount: 75_000 }]);
    });

    it("rule 50: a hold not converted by its time expires and the refund follows the snapshot; the job run twice has no second effect", async () => {
      // Move-in in 12 days; the hold runs out 3 days from now, when 12 days still stand in the database's clock: 50%.
      // Holds earlier tests left running are ended first, so this run has exactly one to expire.
      await kit.call("app_rentals", "select * from rentals.expire_holds(now() + interval '60 days')");
      const due = await activeBooking({ days: 12 });
      const running = await activeBooking({ days: 12 });
      await db.sql.query("update rentals.reservations set hold_until = now() + interval '10 days' where id = $1", [running.reservationId]);
      const { provider, sent } = fakeEmail();
      const fourDaysOn = new Date(Date.now() + 4 * 86_400_000);
      expect(await expireHolds(db.sql, fourDaysOn, { email: provider })).toBe(1);
      expect(await booking(due.reservationId)).toMatchObject({ status: "expired", closed_reason: "The hold ran out" });
      expect((await booking(running.reservationId)).status).toBe("active");
      expect(await bedStatus(due.bed)).toBe("available");
      expect(await refundsOf(due.reservationId)).toMatchObject([{ amount: 75_000, status: "pending", channel: "gateway", automatic: true }]);
      const told = await db.sql.query<{ body: string }>("select body from rentals.notifications where dedupe_key = $1 and user_id = $2", [`reservation:${due.reservationId}:expired`, due.person.id]);
      expect(told).toHaveLength(1);
      expect(told[0].body).toContain("₱750.00 of your holding fee is being returned");
      const emails = sent.length;

      expect(await expireHolds(db.sql, fourDaysOn, { email: provider })).toBe(0);
      expect(await refundsOf(due.reservationId)).toHaveLength(1);
      expect(sent.length).toBe(emails);

      // Scheduled job 3 sends the refund once; a second run sends nothing more.
      const fake = fakeGateway();
      await retryPendingRefunds(db.sql, fake.gateway, { email: provider });
      await retryPendingRefunds(db.sql, fake.gateway, { email: provider });
      const mine = await refundsOf(due.reservationId);
      expect(fake.refundCalls.filter((call) => call.refundId === mine[0].id)).toHaveLength(1);
      expect(mine[0].status).toBe("succeeded");
      // 150,000 paid, 75,000 returned: the ledger says so, and nothing more can be taken than was paid (rule 36).
      expect(await db.sql.query("select type, amount_centavos::int as amount, direction from rentals.ledger_entries where payment_id = $1 order by created_at, id", [due.paymentId])).toEqual([
        { type: "payment", amount: 150_000, direction: "in" },
        { type: "refund", amount: 75_000, direction: "out" },
      ]);
      expect(await one("select refunded_centavos::int as refunded, rentals.payment_refundable(id)::int as left from rentals.payments where id = $1", [due.paymentId])).toEqual({ refunded: 75_000, left: 75_000 });
    });

    it("the refund is sent to the gateway straight away when a person ends the booking, and never twice", async () => {
      const made = await activeBooking({ days: 30 });
      await kit.call(cast.staff, "select rentals.end_reservation($1, 'declined', 'Double booked by mistake')", [made.reservationId]);
      const fake = fakeGateway();
      const { provider } = fakeEmail();
      const first = await sendBookingRefunds(db.sql, fake.gateway, made.reservationId, { email: provider });
      expect(first).toEqual({ centavos: BigInt(150_000), outcomes: ["succeeded"] });
      const second = await sendBookingRefunds(db.sql, fake.gateway, made.reservationId, { email: provider });
      expect(second.outcomes).toEqual([]);
      expect(fake.refundCalls).toHaveLength(1);
      expect(fake.refundCalls[0].amountCentavos).toBe(150_000);
      // Refunded in full: the order is `refunded` (rule 36) and nothing is left to refund.
      expect(await orderStatus(made.orderId)).toBe("refunded");
      expect(await one("select rentals.payment_refundable($1)::int as left", [made.paymentId])).toEqual({ left: 0 });
      await expect(kit.call(cast.admin, "select rentals.request_refund($1, 1, 'One more centavo', 'offline', '')", [made.paymentId])).rejects.toThrow(/never be more than what was paid/);
    });

    it("with the gateway switched off the refund stays waiting and the office is told; nothing is claimed as sent", async () => {
      const made = await activeBooking({ days: 30 });
      await kit.call(made.person, "select rentals.end_reservation($1, 'cancelled', '')", [made.reservationId]);
      const off = fakeGateway({ configured: false });
      const { provider } = fakeEmail();
      const out = await sendBookingRefunds(db.sql, off.gateway, made.reservationId, { email: provider });
      expect(out.outcomes).toEqual(["gateway_off"]);
      expect(off.refundCalls).toEqual([]);
      expect(await refundsOf(made.reservationId)).toMatchObject([{ amount: 150_000, status: "pending" }]);
      expect(await count("rentals.notifications where kind = 'refund.gateway_off' and user_id = $1", [cast.staff.id])).toBeGreaterThan(0);
    });

    it("the preview is for the applicant and office staff only", async () => {
      const made = await activeBooking();
      for (const actor of [made.person, cast.staff, cast.admin] as Actor[]) {
        await expect(kit.call(actor, "select rentals.reservation_refund_preview($1)", [made.reservationId])).resolves.toHaveLength(1);
      }
      for (const actor of [cast.tenant, cast.caretaker, cast.employee] as Actor[]) {
        await expect(kit.call(actor, "select rentals.reservation_refund_preview($1)", [made.reservationId])).rejects.toThrow(/could not be found/);
      }
      await expect(kit.call("anon", "select rentals.reservation_refund_preview($1)", [made.reservationId])).rejects.toThrow(/permission denied/);
    });
  });

  /** Approves the booking's application and sets the terms of the draft lease: Feb 1 to Jul 31, 2027, rent ₱4,000 due on the 5th. */
  async function leaseFor(reservationId: string) {
    const applicationId = (await booking(reservationId)).application_id;
    await kit.call(cast.staff, "select rentals.approve_application($1, '')", [applicationId]);
    const { id: leaseId } = await one<{ id: string }>("select id from rentals.leases where application_id = $1", [applicationId]);
    await kit.setTerms(leaseId, "2027-02-01", "2027-07-31", { rent: 400_000, deposit: 400_000, advance: 400_000 });
    return leaseId;
  }

  describe("rule 35: the holding fee is credited to the first rent charge, once", () => {
    it("activating the lease turns the fee into a payment on the first rent charge (worked by hand)", async () => {
      const made = await activeBooking();
      const leaseId = await leaseFor(made.reservationId);
      await kit.call(cast.staff, "select rentals.activate_lease($1)", [leaseId]);

      expect((await booking(made.reservationId)).status).toBe("converted");
      expect(await bedStatus(made.bed)).toBe("occupied");
      // Charges: rent Feb..Jul 6 × 400,000, advance 400,000, deposit 400,000 = 3,200,000.
      // The fee of 150,000 goes on February's rent: 250,000 of it is left. Nothing else is touched.
      const charges = await kit.charges(leaseId);
      expect(charges.map((charge) => [charge.type, charge.due_date, charge.amount, charge.paid, charge.status])).toEqual([
        ["advance", "2027-02-01", 400_000, 0, "unpaid"],
        ["deposit", "2027-02-01", 400_000, 0, "unpaid"],
        ["rent", "2027-02-05", 400_000, 150_000, "partial"],
        ["rent", "2027-03-05", 400_000, 0, "unpaid"],
        ["rent", "2027-04-05", 400_000, 0, "unpaid"],
        ["rent", "2027-05-05", 400_000, 0, "unpaid"],
        ["rent", "2027-06-05", 400_000, 0, "unpaid"],
        ["rent", "2027-07-05", 400_000, 0, "unpaid"],
      ]);
      expect(await kit.payment(made.paymentId)).toMatchObject({ status: "confirmed", amount: 150_000, applied: 150_000, refunded: 0, lease_id: leaseId, method: "gateway" });
      // Credited once: one payment, one allocation, one receipt, one ledger row for the money that came in once.
      expect(await count("rentals.payments where reservation_id = $1", [made.reservationId])).toBe(1);
      expect(await db.sql.query("select amount_centavos::int as amount from rentals.payment_allocations where payment_id = $1", [made.paymentId])).toEqual([{ amount: 150_000 }]);
      expect(await count("rentals.receipts where payment_id = $1", [made.paymentId])).toBe(1);
      expect(await count("rentals.ledger_entries where payment_id = $1", [made.paymentId])).toBe(1);
      // What is left to pay at move-in is what the listing showed: 1,200,000 − 150,000 = 1,050,000.
      const dueAtMoveIn = charges.slice(0, 3).reduce((sum, charge) => sum + charge.amount - charge.paid, 0);
      expect(dueAtMoveIn).toBe(1_050_000);
      expect((await booking(made.reservationId)).cost_snapshot?.due_at_move_in_centavos).toBe(1_050_000);
      // The tenant never pays it twice: the whole lease costs 3,200,000 and 3,050,000 is left.
      expect(await one("select rentals.lease_outstanding($1)::int as owed", [leaseId])).toEqual({ owed: 3_050_000 });
      // Activating again is refused, so it cannot be credited again.
      await expect(kit.call(cast.staff, "select rentals.activate_lease($1)", [leaseId])).rejects.toThrow(/Only a draft lease/);
      // A converted booking is not refunded by the expiry job.
      const expired = await kit.call("app_rentals", "select reservation_id from rentals.expire_holds(now() + interval '30 days')");
      expect(expired.map((row) => row.reservation_id)).not.toContain(made.reservationId);
      expect((await booking(made.reservationId)).status).toBe("converted");
      expect(await refundsOf(made.reservationId)).toEqual([]);
    });

    it("a fee larger than the first rent charge fills that charge only; the rest stays on the lease, not yet applied", async () => {
      const person = await kit.person();
      const bed = await bookableBed({ holding_fee_centavos: 400_000 });
      const made = await book(person, bed, { fee: 400_000 });
      const out = await paid(made.orderId, 400_000);
      const applicationId = (await booking(made.reservationId)).application_id;
      await kit.call(cast.staff, "select rentals.approve_application($1, '')", [applicationId]);
      const { id: leaseId } = await one<{ id: string }>("select id from rentals.leases where application_id = $1", [applicationId]);
      // Starts on the 16th of a 30-day month: the first rent charge is 400,000 × 15 / 30 = 200,000.
      await kit.setTerms(leaseId, "2027-04-16", "2027-07-31", { rent: 400_000, deposit: 0, advance: 0 });
      await kit.call(cast.staff, "select rentals.activate_lease($1)", [leaseId]);
      const charges = await kit.charges(leaseId);
      expect([charges[0].amount, charges[0].paid, charges[0].status]).toEqual([200_000, 200_000, "paid"]);
      expect(charges.slice(1).every((charge) => charge.paid === 0)).toBe(true);
      expect(await kit.payment(out.payment_id as string)).toMatchObject({ amount: 400_000, applied: 200_000, lease_id: leaseId });
    });

    it("a staff hold with no fee converts with nothing to credit", async () => {
      const person = await kit.person();
      const unit = await kit.unitForRent();
      const made = await kit.draftLease(person, unit);
      await kit.call(cast.staff, "select rentals.place_hold($1, 2, '')", [made.applicationId]);
      await kit.setTerms(made.leaseId, "2027-02-01", "2027-04-30");
      await kit.call(cast.staff, "select rentals.activate_lease($1)", [made.leaseId]);
      expect((await kit.charges(made.leaseId)).every((charge) => charge.paid === 0)).toBe(true);
    });
  });

  describe("rule 49: check-in by booking code", () => {
    it("is refused until the lease is active and the charges due at move-in are paid; then it is recorded once", async () => {
      const made = await activeBooking();
      const lookup = async (actor: Actor, code = made.code) => (await kit.call<{ out: { ready: boolean; problem: string | null; name: string; place: string; status: string } }>(actor, "select rentals.check_in_lookup($1) as out", [code]))[0].out;

      // The booking is paid, but there is no active lease yet.
      expect(await lookup(cast.staff)).toMatchObject({ ready: false, problem: expect.stringContaining("not active yet"), status: "active" });
      await expect(kit.call(cast.staff, "select rentals.check_in($1)", [made.code])).rejects.toThrow(/lease for this booking is not active yet/);

      const leaseId = await leaseFor(made.reservationId);
      await kit.call(cast.staff, "select rentals.activate_lease($1)", [leaseId]);
      // Due at move-in: advance 400,000 + deposit 400,000 + what is left of the first rent charge, 250,000 = 1,050,000.
      // (That rent falls due on Feb 5, after the start date; it still counts, as in the move-in breakdown.)
      await expect(kit.call(cast.caretaker, "select rentals.check_in($1)", [made.code])).rejects.toThrow(/₱10,500\.00 of the charges due at move-in is still unpaid/);
      await kit.pay(leaseId, 1_000_000);
      await expect(kit.call(cast.caretaker, "select rentals.check_in($1)", [made.code])).rejects.toThrow(/₱500\.00 of the charges due at move-in is still unpaid/);
      expect((await booking(made.reservationId)).checked_in_at).toBeNull();
      await kit.pay(leaseId, 50_000);

      // March's rent is not due at move-in, so it does not stand in the way. Small letters and spaces in the code are fine.
      expect(await lookup(cast.caretaker, ` ${made.code.slice(0, 4).toLowerCase()}-${made.code.slice(4)} `)).toMatchObject({ ready: true, problem: null, status: "converted" });
      await kit.call(cast.caretaker, "select rentals.check_in($1)", [made.code.toLowerCase()]);
      const row = await one<{ checked_in_at: string | null; checked_in_by: string | null }>("select checked_in_at, checked_in_by from rentals.reservations where id = $1", [made.reservationId]);
      expect(row.checked_in_at).not.toBeNull();
      expect(row.checked_in_by).toBe(cast.caretaker.id);
      expect(await events(made.reservationId)).toEqual(["created", "activated", "converted", "checked_in"]);
      expect(await count("rentals.audit_log where action = 'reservation.checked_in' and record_id = $1", [made.reservationId])).toBe(1);

      await expect(kit.call(cast.staff, "select rentals.check_in($1)", [made.code])).rejects.toThrow(/already checked in/);
      expect(await events(made.reservationId)).toHaveLength(4);
    });

    it("a caretaker checks in only for their own properties; other roles and unknown codes get the same answer", async () => {
      const made = await activeBooking();
      for (const actor of [otherCaretaker, cast.tenant, cast.employee, made.person] as Actor[]) {
        await expect(kit.call(actor, "select rentals.check_in_lookup($1)", [made.code])).rejects.toThrow(/No booking has that code/);
        await expect(kit.call(actor, "select rentals.check_in($1)", [made.code])).rejects.toThrow(/No booking has that code/);
      }
      await expect(kit.call(cast.staff, "select rentals.check_in_lookup('ZZZZZZZZ')")).rejects.toThrow(/No booking has that code/);
      await expect(kit.call(cast.staff, "select rentals.check_in_lookup('  ')")).rejects.toThrow(/Enter the booking code/);
      for (const call of ["check_in_lookup", "check_in"]) {
        await expect(kit.call("anon", `select rentals.${call}($1)`, [made.code])).rejects.toThrow(/permission denied/);
      }
      for (const actor of [cast.caretaker, cast.staff, cast.admin] as Actor[]) {
        await expect(kit.call(actor, "select rentals.check_in_lookup($1)", [made.code])).resolves.toHaveLength(1);
      }
    });

    it("a booking that ended cannot be checked in", async () => {
      const made = await activeBooking();
      await kit.call(made.person, "select rentals.end_reservation($1, 'cancelled', '')", [made.reservationId]);
      await expect(kit.call(cast.staff, "select rentals.check_in($1)", [made.code])).rejects.toThrow(/has ended \(cancelled\)/);
    });
  });

  describe("policies: reservations and what step 13 added to them, per role", () => {
    it("the applicant reads their own booking and its code; office staff read all; a caretaker, another tenant and a visitor read none", async () => {
      const made = await activeBooking();
      const read = (actor: Actor) => kit.call(actor, "select booking_code from rentals.reservations where id = $1", [made.reservationId]);
      expect(await read(made.person)).toEqual([{ booking_code: made.code }]);
      for (const actor of [cast.staff, cast.admin] as Actor[]) expect(await read(actor)).toEqual([{ booking_code: made.code }]);
      for (const actor of [cast.tenant, cast.employee, cast.caretaker, otherCaretaker] as Actor[]) expect(await read(actor)).toEqual([]);
      await expect(read("anon")).rejects.toThrow(/permission denied/);
    });

    it("nobody writes a reservation directly, and the internal functions cannot be called by a signed-in person", async () => {
      const made = await activeBooking();
      for (const actor of [made.person, cast.caretaker, cast.staff, cast.admin] as Actor[]) {
        await expect(kit.call(actor, "update rentals.reservations set checked_in_at = now() where id = $1", [made.reservationId])).rejects.toThrow(/permission denied/);
        for (const call of [
          "rentals.reservation_close($1, 'declined', 'x')",
          "rentals.reservation_refund_percent($1, 'declined')",
          "rentals.check_in_problem($1)",
          "rentals.booking_code_new()",
        ]) {
          await expect(kit.call(actor, `select ${call}`, call.includes("$1") ? [made.reservationId] : []), call).rejects.toThrow(/permission denied/);
        }
        await expect(kit.call(actor, "select * from rentals.expire_unpaid_orders(now())")).rejects.toThrow(/permission denied/);
      }
    });
  });

  describe("the webhook and the booking code (rules 45, 46)", () => {
    it("the confirmation message carries the booking code, and the office is told once", async () => {
      const bed = await bookableBed();
      const person = await kit.person();
      const [row] = await kit.call(person, "select rentals.start_booking($1, $2, 6, 1, '', null, true, $3) as id", [bed, await day(30), FEE]);
      const fake = fakeGateway();
      const { provider } = fakeEmail();
      await db.sql.query("select rentals.order_attach_checkout($1, 'fake', $2, $3)", [row.id, `cs_test_${row.id}`, `https://pay.example.test/checkout/${row.id}`]);
      const deliver = () => handleWebhook(fake.delivery(fake.paidEvent("evt_book_hook", `cs_test_${row.id}`, "pay_book_hook", FEE)), { gateway: fake.gateway, sql: () => db.sql, notify: { email: provider } });
      expect((await deliver()).status).toBe(200);
      expect(await (await deliver()).json()).toEqual({ ok: true, result: "duplicate" });
      const { booking_code: code } = await one<{ booking_code: string }>("select booking_code from rentals.reservations r join rentals.orders o on o.reservation_id = r.id where o.id = $1", [row.id]);
      const told = await db.sql.query<{ title: string; body: string }>("select title, body from rentals.notifications where user_id = $1 and kind = 'booking.confirmed'", [person.id]);
      expect(told).toHaveLength(1);
      expect(told[0].title).toBe(`Booking confirmed: code ${code}`);
      expect(told[0].body).toContain(`Your booking code is ${code}.`);
      expect(await count("rentals.notifications where user_id = $1 and kind = 'booking.confirmed'", [cast.staff.id])).toBeGreaterThan(0);
      // A forged delivery for another booking activates nothing (rule 32).
      const other = await book(await kit.person(), await bookableBed());
      const forged = await handleWebhook(fake.delivery(fake.paidEvent("evt_book_forged", `cs_${other.orderId}`, "pay_book_forged", FEE), "not-the-secret"), { gateway: fake.gateway, sql: () => db.sql, notify: { email: provider } });
      expect(forged.status).toBe(401);
      expect((await booking(other.reservationId)).status).toBe("pending_payment");
    });
  });
});
