import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { makeProperty } from "../helpers/inventory";
import { leasing } from "../helpers/leasing";

let db: TestDb;
let cast: Cast;
let kit: ReturnType<typeof leasing>;
let serial = 0;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  const property = await makeProperty(db, "Test Property A");
  await db.as(cast.admin, (run) => run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2)", [property, cast.caretaker.id]));
  kit = leasing(db, cast, property);
});
afterAll(() => db.close());

type Out = { result: string; order_id?: string; payment_id?: string; refund_id?: string };
type OrderLine = { status: string; total: number; payer_id: string; purpose: string; lease_id: string; reference: string | null };

const one = async <T>(text: string, params: unknown[] = []) => (await db.sql.query<T>(text, params))[0];
const order = (id: string) =>
  one<OrderLine>("select status, total_centavos::int as total, payer_id, purpose, lease_id, gateway_reference as reference from rentals.orders where id = $1", [id]);

/** The tenant starts a checkout for these charges; the server then stores the gateway's reference. */
async function checkout(tenant: Actor, chargeIds: string[], attach = true) {
  const [row] = await kit.call(tenant, "select rentals.create_charges_order($1) as id", [chargeIds]);
  if (attach) await kit.call("app_rentals", "select rentals.order_attach_checkout($1, 'fake', $2, $3)", [row.id, `cs_${row.id}`, `https://pay.example.test/${row.id}`]);
  return row.id;
}

/** A verified "paid" event, as the server hands it to the database after checking the signature. */
async function paid(orderId: string, amount: number, options: { eventId?: string; paymentId?: string; paidAt?: string } = {}) {
  serial += 1;
  const [row] = await kit.call<{ out: Out }>("app_rentals", "select rentals.webhook_record('fake', $1, 'payment.paid', $2::jsonb) as out", [
    options.eventId ?? `evt_${serial}`,
    JSON.stringify({ order_reference: `cs_${orderId}`, gateway_payment_id: options.paymentId ?? `pay_${serial}`, amount_centavos: amount, ...(options.paidAt ? { paid_at: options.paidAt } : {}) }),
  ]);
  return row.out;
}

const refundRow = (id: string) =>
  one<{ status: string; amount: number; channel: string; automatic: boolean }>("select status, amount_centavos::int as amount, channel, automatic from rentals.refunds where id = $1", [id]);
const refundable = async (paymentId: string) => (await one<{ n: number }>("select rentals.payment_refundable($1)::int as n", [paymentId])).n;
const ledger = (leaseId: string) =>
  db.sql.query<{ type: string; amount: number; direction: string }>("select type, amount_centavos::int as amount, direction from rentals.ledger_entries where lease_id = $1 order by occurred_at, created_at, id", [leaseId]);

describe("rule 28: an order's amounts come from the charges, never from the browser", () => {
  it("the function takes which charges and nothing else; each line is what is still owed (worked by hand)", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    // Staff record ₱2,000.00 in cash first: January's rent (516,129) has 316,129 left.
    await kit.pay(leaseId, 200_000);
    const charges = await kit.charges(leaseId);
    const orderId = await checkout(tenant, [charges[0].id, charges[1].id]);
    // 316,129 + 1,000,000 (advance) = 1,316,129.
    expect(await order(orderId)).toMatchObject({ status: "pending", total: 1_316_129, payer_id: tenant.id, purpose: "charges", lease_id: leaseId });
    const items = await db.sql.query("select description, amount_centavos::int as amount from rentals.order_items where order_id = $1 order by amount_centavos", [orderId]);
    expect(items).toEqual([
      { description: "Rent: Jan 16, 2027 to Jan 31, 2027", amount: 316_129 },
      { description: "Advance rent", amount: 1_000_000 },
    ]);
    const args = await one<{ args: string }>("select pg_get_function_identity_arguments('rentals.create_charges_order(uuid[])'::regprocedure) as args");
    expect(args.args).toBe("p_charge_ids uuid[]");
  });

  it("refuses no charges, a paid or void charge, another person's charges, and charges of two leases", async () => {
    const a = await kit.activeLease();
    const b = await kit.activeLease(a.tenant);
    const other = await kit.activeLease();
    const [first] = await kit.charges(a.leaseId);
    const [second] = await kit.charges(b.leaseId);
    const [foreign] = await kit.charges(other.leaseId);
    await expect(checkout(a.tenant, [])).rejects.toThrow(/Tick at least one charge/);
    await expect(checkout(a.tenant, [foreign.id])).rejects.toThrow(/could not be found/);
    await expect(checkout(other.tenant, [first.id])).rejects.toThrow(/could not be found/);
    await expect(checkout(a.tenant, [first.id, second.id])).rejects.toThrow(/one lease at a time/);
    await kit.pay(a.leaseId, 516_129);
    await expect(checkout(a.tenant, [first.id])).rejects.toThrow(/could not be found/);
    const next = (await kit.charges(a.leaseId))[1];
    await expect(checkout(a.tenant, [first.id, next.id])).rejects.toThrow(/no longer open/);
    for (const actor of [cast.staff, cast.admin, cast.caretaker, cast.employee] as Actor[]) {
      await expect(checkout(actor, [next.id])).rejects.toThrow(/could not be found/);
    }
    await expect(checkout("anon", [next.id])).rejects.toThrow(/permission denied/);
  });

  it("the amount the gateway reports must equal the order's total, or nothing is recorded", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const [rent] = await kit.charges(leaseId);
    const orderId = await checkout(tenant, [rent.id]);
    expect(await paid(orderId, 516_128)).toMatchObject({ result: "amount_mismatch" });
    expect(await paid(orderId, 1)).toMatchObject({ result: "amount_mismatch" });
    expect((await order(orderId)).status).toBe("pending");
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.payments where lease_id = $1", [leaseId])).n).toBe(0);
    expect((await kit.charges(leaseId))[0]).toMatchObject({ paid: 0, status: "unpaid" });
  });
});

describe("rule 29: an order is a fixed list paid by one person, and it expires", () => {
  it("its total does not move after it is made; a payment still applies oldest first (worked by hand)", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const [rent] = await kit.charges(leaseId);
    const orderId = await checkout(tenant, [rent.id]);
    expect((await order(orderId)).total).toBe(516_129);
    // While the checkout is open, staff record ₱2,000.00 in cash on the same charge.
    await kit.pay(leaseId, 200_000);
    expect((await order(orderId)).total).toBe(516_129);
    // The online payment of 516,129: 316,129 completes January's rent, the other 200,000 goes to the advance.
    expect(await paid(orderId, 516_129)).toMatchObject({ result: "paid" });
    expect((await kit.charges(leaseId)).slice(0, 2).map((charge) => [charge.type, charge.paid, charge.status])).toEqual([
      ["rent", 516_129, "paid"],
      ["advance", 200_000, "partial"],
    ]);
    expect((await order(orderId)).status).toBe("paid");
  });

  it("no connection edits an order or its lines", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const [rent] = await kit.charges(leaseId);
    const orderId = await checkout(tenant, [rent.id]);
    await expect(kit.call("app_rentals", "update rentals.orders set total_centavos = 1 where id = $1", [orderId])).rejects.toThrow(/not edited/);
    await expect(kit.call("app_rentals", "update rentals.orders set status = 'paid' where id = $1", [orderId])).rejects.toThrow(/not edited/);
    await expect(db.sql.query("delete from rentals.orders where id = $1", [orderId])).rejects.toThrow(/append-only/);
    await expect(db.sql.query("update rentals.order_items set amount_centavos = 1 where order_id = $1", [orderId])).rejects.toThrow(/append-only/);
    await expect(db.sql.query("delete from rentals.order_items where order_id = $1", [orderId])).rejects.toThrow(/append-only/);
    await expect(kit.call("app_rentals", "select rentals.order_attach_checkout($1, 'fake', 'cs_other', 'https://pay.example.test/x')", [orderId])).rejects.toThrow(/not waiting for a checkout/);
  });

  it("expires after the minutes in settings; the job run twice changes nothing the second time", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const [rent] = await kit.charges(leaseId);
    const orderId = await checkout(tenant, [rent.id]);
    const life = await one<{ minutes: number }>("select round(extract(epoch from (expires_at - created_at)) / 60)::int as minutes from rentals.orders where id = $1", [orderId]);
    expect(life.minutes).toBe(30);
    const expire = (minutes: number) => kit.call<{ order_id: string }>("app_rentals", "select order_id from rentals.expire_unpaid_orders(now() + make_interval(mins => $1))", [minutes]);
    expect((await expire(29)).map((row) => row.order_id)).not.toContain(orderId);
    expect((await order(orderId)).status).toBe("pending");
    expect((await expire(31)).map((row) => row.order_id)).toContain(orderId);
    expect((await order(orderId)).status).toBe("expired");
    expect(await expire(31)).toEqual([]);
  });

  it("an expired order cannot be paid: money that still arrives is recorded, applied to nothing and refunded in full", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const [rent] = await kit.charges(leaseId);
    const orderId = await checkout(tenant, [rent.id]);
    await kit.call("app_rentals", "select * from rentals.expire_unpaid_orders(now() + interval '31 minutes')");
    const out = await paid(orderId, 516_129);
    expect(out.result).toBe("late_refunded");
    expect((await order(orderId)).status).toBe("expired");
    expect(await kit.payment(out.payment_id!)).toMatchObject({ status: "confirmed", amount: 516_129, applied: 0, refunded: 0, method: "gateway" });
    expect((await kit.charges(leaseId))[0]).toMatchObject({ paid: 0, status: "unpaid" });
    expect(await refundRow(out.refund_id!)).toEqual({ status: "pending", amount: 516_129, channel: "gateway", automatic: true });
    // The money on its way back cannot be applied to a charge by staff in the meantime.
    await expect(kit.call(cast.staff, "select rentals.apply_payment_credit($1, null)", [out.payment_id])).rejects.toThrow(/already applied or refunded/);
    // When the gateway confirms the refund: money in, money out, nothing kept.
    await kit.call("app_rentals", "select rentals.refund_succeed($1, 'ref_late_1')", [out.refund_id]);
    expect(await kit.payment(out.payment_id!)).toMatchObject({ applied: 0, refunded: 516_129 });
    expect(await ledger(leaseId)).toEqual([
      { type: "payment", amount: 516_129, direction: "in" },
      { type: "refund", amount: 516_129, direction: "out" },
    ]);
  });

  it("a payment made after the order's time, on an order the job has not reached yet, is treated the same", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const [rent] = await kit.charges(leaseId);
    const orderId = await checkout(tenant, [rent.id]);
    const late = await one<{ at: string }>("select (expires_at + interval '1 second')::text as at from rentals.orders where id = $1", [orderId]);
    const out = await paid(orderId, 516_129, { paidAt: late.at });
    expect(out.result).toBe("late_refunded");
    expect((await order(orderId)).status).toBe("expired");
    expect((await kit.charges(leaseId))[0].status).toBe("unpaid");
  });

  it("a new checkout for the same lease cancels the one left open; the payer or staff can cancel; a paid one cannot be cancelled", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const charges = await kit.charges(leaseId);
    const first = await checkout(tenant, [charges[0].id]);
    const second = await checkout(tenant, [charges[0].id, charges[1].id]);
    expect((await order(first)).status).toBe("cancelled");
    expect((await order(second)).status).toBe("pending");
    // Money for the cancelled one is returned, not applied.
    expect((await paid(first, 516_129)).result).toBe("late_refunded");

    const other = await kit.person();
    await expect(kit.call(other, "select rentals.cancel_order($1)", [second])).rejects.toThrow(/could not be found/);
    await expect(kit.call(cast.caretaker, "select rentals.cancel_order($1)", [second])).rejects.toThrow(/could not be found/);
    await kit.call(tenant, "select rentals.cancel_order($1)", [second]);
    expect((await order(second)).status).toBe("cancelled");
    await expect(kit.call(tenant, "select rentals.cancel_order($1)", [second])).rejects.toThrow(/already cancelled/);

    const third = await checkout(tenant, [charges[0].id]);
    await kit.call(cast.staff, "select rentals.cancel_order($1)", [third]);
    const fourth = await checkout(tenant, [charges[0].id]);
    await paid(fourth, 516_129);
    await expect(kit.call(tenant, "select rentals.cancel_order($1)", [fourth])).rejects.toThrow(/already paid/);
  });

  it("SPEC §7: no more than ten checkouts an hour from one person", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const [rent] = await kit.charges(leaseId);
    for (let index = 0; index < 10; index += 1) await checkout(tenant, [rent.id], false);
    await expect(checkout(tenant, [rent.id], false)).rejects.toThrow(/wait an hour/);
  });

  it("anyone may ask for what is already due to be expired, and only that", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const [rent] = await kit.charges(leaseId);
    const orderId = await checkout(tenant, [rent.id]);
    await kit.call("anon", "select rentals.expire_stale()");
    await kit.call(tenant, "select rentals.expire_stale()");
    expect((await order(orderId)).status).toBe("pending");
  });
});

describe("rule 31: a payment is counted exactly once", () => {
  it("the same event delivered three times counts once: one payment, one receipt, one ledger row", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const charges = await kit.charges(leaseId);
    const orderId = await checkout(tenant, [charges[0].id, charges[1].id]);
    // 516,129 + 1,000,000 = 1,516,129.
    const options = { eventId: "evt_three_times", paymentId: "pay_three_times" };
    expect((await paid(orderId, 1_516_129, options)).result).toBe("paid");
    expect((await paid(orderId, 1_516_129, options)).result).toBe("duplicate");
    expect((await paid(orderId, 1_516_129, options)).result).toBe("duplicate");
    const payments = await db.sql.query<{ id: string; amount: number; applied: number }>("select id, amount_centavos::int as amount, applied_centavos::int as applied from rentals.payments where order_id = $1", [orderId]);
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ amount: 1_516_129, applied: 1_516_129 });
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.receipts where payment_id = $1", [payments[0].id])).n).toBe(1);
    expect(await ledger(leaseId)).toEqual([{ type: "payment", amount: 1_516_129, direction: "in" }]);
    expect((await kit.charges(leaseId)).slice(0, 3).map((charge) => [charge.type, charge.paid, charge.status])).toEqual([
      ["rent", 516_129, "paid"],
      ["advance", 1_000_000, "paid"],
      ["deposit", 0, "unpaid"],
    ]);
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.webhook_events where event_id = 'evt_three_times'")).n).toBe(1);
    expect(await one("select type, result, processed_at is not null as processed from rentals.webhook_events where event_id = 'evt_three_times'")).toEqual({ type: "payment.paid", result: "paid", processed: true });
  });

  it("a different event about the same gateway payment is not counted again either", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const [rent] = await kit.charges(leaseId);
    const orderId = await checkout(tenant, [rent.id]);
    expect((await paid(orderId, 516_129, { eventId: "evt_a", paymentId: "pay_same" })).result).toBe("paid");
    expect((await paid(orderId, 516_129, { eventId: "evt_b", paymentId: "pay_same" })).result).toBe("duplicate_payment");
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.payments where order_id = $1", [orderId])).n).toBe(1);
  });

  it("a second, separate payment for an order already paid is returned in full", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const [rent] = await kit.charges(leaseId);
    const orderId = await checkout(tenant, [rent.id]);
    expect((await paid(orderId, 516_129)).result).toBe("paid");
    const again = await paid(orderId, 516_129);
    expect(again.result).toBe("late_refunded");
    expect(await kit.payment(again.payment_id!)).toMatchObject({ applied: 0 });
    expect((await order(orderId)).status).toBe("paid");
    expect((await kit.charges(leaseId))[1]).toMatchObject({ type: "advance", paid: 0 });
  });

  it("the unique constraint itself refuses a second row for one event id", async () => {
    await db.sql.query("insert into rentals.webhook_events (provider, event_id) values ('fake', 'evt_unique')");
    await expect(db.sql.query("insert into rentals.webhook_events (provider, event_id) values ('fake', 'evt_unique')")).rejects.toThrow(/webhook_events_event_unique/);
    await expect(db.sql.query("delete from rentals.webhook_events where event_id = 'evt_unique'")).rejects.toThrow(/append-only/);
  });

  it("an event for no known order, or of a type not used, is stored and changes nothing", async () => {
    const [unknown] = await kit.call<{ out: Out }>("app_rentals", "select rentals.webhook_record('fake', 'evt_nobody', 'payment.paid', $1::jsonb) as out", [
      JSON.stringify({ order_reference: "cs_nobody", gateway_payment_id: "pay_nobody", amount_centavos: 100 }),
    ]);
    expect(unknown.out.result).toBe("unknown_order");
    const [ignored] = await kit.call<{ out: Out }>("app_rentals", "select rentals.webhook_record('fake', 'evt_other', 'ignored', '{}'::jsonb) as out");
    expect(ignored.out.result).toBe("ignored");
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.payments where gateway_payment_id = 'pay_nobody'")).n).toBe(0);
  });
});

describe("rule 32: only the verified webhook or a staff action marks anything paid", () => {
  it("no signed-in person, of any role, can run the functions the webhook uses or write an order", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const [rent] = await kit.charges(leaseId);
    const orderId = await checkout(tenant, [rent.id]);
    for (const actor of [tenant, cast.tenant, cast.employee, cast.caretaker, cast.staff, cast.admin] as Actor[]) {
      for (const text of [
        "select rentals.webhook_record('fake', 'evt_forged', 'payment.paid', '{}'::jsonb)",
        `select rentals.order_mark_paid('cs_${orderId}', 'pay_forged', 516129, now())`,
        `select rentals.order_set_status('${orderId}', 'paid')`,
        `select rentals.order_attach_checkout('${orderId}', 'fake', 'cs_forged', 'https://pay.example.test/x')`,
        `select * from rentals.expire_unpaid_orders(now())`,
        `select rentals.refund_succeed('${orderId}', null)`,
        `select rentals.refund_fail('${orderId}', '')`,
        `select rentals.refund_mark_sent('${orderId}')`,
        `select rentals.refund_attach_gateway('${orderId}', 'ref_x')`,
        `select rentals.refund_open('${orderId}', 1, 'forged', 'offline', false, '')`,
        `select rentals.payment_confirm('${orderId}', true)`,
      ]) {
        await expect(kit.call(actor, text), text).rejects.toThrow(/permission denied/);
      }
      await expect(kit.call(actor, "update rentals.orders set status = 'paid' where id = $1", [orderId])).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "insert into rentals.webhook_events (provider, event_id) values ('fake', 'evt_x')")).rejects.toThrow(/permission denied/);
    }
    for (const text of ["select rentals.webhook_record('fake', 'evt_forged', 'payment.paid', '{}'::jsonb)", "select rentals.create_charges_order(null)"]) {
      await expect(kit.call("anon", text)).rejects.toThrow(/permission denied/);
    }
    expect((await order(orderId)).status).toBe("pending");
  });
});

describe("rule 36: refunds (worked by hand)", () => {
  it("an offline refund comes off the latest charges first, recomputes them and writes the ledger", async () => {
    const { leaseId } = await kit.activeLease();
    const paymentId = await kit.pay(leaseId, 6_016_129);
    // ₱7,000.00 is more than the staff limit of ₱5,000.00, so it needs an admin.
    await expect(kit.call(cast.staff, "select rentals.request_refund($1, 700000, 'Leaving early', 'offline', '')", [paymentId])).rejects.toThrow(/up to ₱5,000\.00 on one payment/);
    const [made] = await kit.call(cast.admin, "select rentals.request_refund($1, 700000, 'Leaving early', 'offline', 'CASH-1') as id", [paymentId]);
    expect(await refundRow(made.id)).toEqual({ status: "succeeded", amount: 700_000, channel: "offline", automatic: false });
    // Latest due first: April (500,000, due Apr 5) loses all of it; March (1,000,000, due Mar 5) loses the other 200,000.
    expect((await kit.charges(leaseId)).map((charge) => [charge.period_start, charge.paid, charge.status])).toEqual([
      ["2027-01-16", 516_129, "paid"],
      [null, 1_000_000, "paid"],
      [null, 2_000_000, "paid"],
      ["2027-02-01", 1_000_000, "paid"],
      ["2027-03-01", 800_000, "partial"],
      ["2027-04-01", 0, "unpaid"],
    ]);
    // 6,016,129 − 700,000 = 5,316,129 still applied.
    expect(await kit.payment(paymentId)).toMatchObject({ amount: 6_016_129, applied: 5_316_129, refunded: 700_000 });
    const lines = await ledger(leaseId);
    expect(lines.filter((line) => line.type !== "deposit_received")).toEqual([
      { type: "payment", amount: 6_016_129, direction: "in" },
      { type: "refund", amount: 700_000, direction: "out" },
    ]);
    // Step 15, rule 41: the deposit part of the payment is also on the ledger as deposit held. It moves no new money.
    expect(lines.filter((line) => line.type === "deposit_received")).toEqual([{ type: "deposit_received", amount: 2_000_000, direction: "none" }]);
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.audit_log where action = 'refund.requested' and record_id = $1", [made.id])).n).toBe(1);

    // A refund can never exceed what was paid: 5,316,129 is left, one centavo more is refused.
    expect(await refundable(paymentId)).toBe(5_316_129);
    await expect(kit.call(cast.admin, "select rentals.request_refund($1, 5316130, 'Too much', 'offline', '')", [paymentId])).rejects.toThrow(/never be more than what was paid. Up to ₱53,161\.29/);
    await kit.call(cast.admin, "select rentals.request_refund($1, 5316129, 'Everything back', 'offline', '')", [paymentId]);
    expect(await kit.payment(paymentId)).toMatchObject({ applied: 0, refunded: 6_016_129 });
    expect((await kit.charges(leaseId)).every((charge) => charge.status === "unpaid" && charge.paid === 0)).toBe(true);
    await expect(kit.call(cast.admin, "select rentals.request_refund($1, 1, 'One more', 'offline', '')", [paymentId])).rejects.toThrow(/never be more than what was paid/);
  });

  it("the staff limit counts every refund on the payment, so it cannot be passed in pieces", async () => {
    const { leaseId } = await kit.activeLease();
    const paymentId = await kit.pay(leaseId, 2_000_000);
    await kit.call(cast.staff, "select rentals.request_refund($1, 300000, 'Part back', 'offline', '')", [paymentId]);
    // 300,000 + 200,001 = 500,001: one centavo over the ₱5,000.00 limit.
    await expect(kit.call(cast.staff, "select rentals.request_refund($1, 200001, 'More back', 'offline', '')", [paymentId])).rejects.toThrow(/needs an admin/);
    await kit.call(cast.staff, "select rentals.request_refund($1, 200000, 'More back', 'offline', '')", [paymentId]);
    await expect(kit.call(cast.staff, "select rentals.request_refund($1, 1, 'And more', 'offline', '')", [paymentId])).rejects.toThrow(/needs an admin/);
    await kit.call(cast.admin, "select rentals.request_refund($1, 1, 'And more', 'offline', '')", [paymentId]);
    expect(await kit.payment(paymentId)).toMatchObject({ refunded: 500_001 });
  });

  it("money the payment has not applied is refunded first, and no charge changes", async () => {
    const { leaseId } = await kit.activeLease();
    const [fee] = await db.sql.query<{ id: string }>("insert into rentals.charges (lease_id, type, amount_centavos, due_date, description) values ($1, 'other', 50000, '2027-01-10', 'Key card') returning id", [leaseId]);
    const paymentId = await kit.pay(leaseId, 566_129); // the fee (50,000) and January's rent (516,129)
    await kit.call(cast.admin, "select rentals.void_charge($1, 'Waived')", [fee.id]);
    // 50,000 is now not applied. Refund 30,000 of it.
    await kit.call(cast.staff, "select rentals.request_refund($1, 30000, 'Fee waived', 'offline', '')", [paymentId]);
    expect(await kit.payment(paymentId)).toMatchObject({ applied: 516_129, refunded: 30_000 });
    expect((await kit.charges(leaseId))[0]).toMatchObject({ type: "rent", paid: 516_129, status: "paid" });
    expect((await one<{ n: number }>("select rentals.payment_unapplied($1)::int as n", [paymentId])).n).toBe(20_000);
  });

  it("only office staff refund, with a reason, and only a confirmed payment; the gateway channel is for online payments", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const paymentId = await kit.pay(leaseId, 100_000);
    for (const actor of [tenant, cast.tenant, cast.employee, cast.caretaker] as Actor[]) {
      await expect(kit.call(actor, "select rentals.request_refund($1, 100, 'Please', 'offline', '')", [paymentId])).rejects.toThrow(/Only office staff/);
      await expect(kit.call(actor, "select rentals.resolve_refund($1, true, 'Please')", [paymentId])).rejects.toThrow(/Only office staff/);
    }
    await expect(kit.call("anon", "select rentals.request_refund($1, 100, 'Please', 'offline', '')", [paymentId])).rejects.toThrow(/permission denied/);
    await expect(kit.call(cast.staff, "select rentals.request_refund($1, 100, '', 'offline', '')", [paymentId])).rejects.toThrow(/Give a reason/);
    await expect(kit.call(cast.staff, "select rentals.request_refund($1, 0, 'Nothing', 'offline', '')", [paymentId])).rejects.toThrow(/Enter the amount/);
    await expect(kit.call(cast.staff, "select rentals.request_refund($1, 100, 'By card', 'gateway', '')", [paymentId])).rejects.toThrow(/Only a payment made online/);
    await expect(kit.call(cast.staff, "select rentals.request_refund($1, 100, 'Somehow', 'pigeon', '')", [paymentId])).rejects.toThrow(/Choose how the money goes back/);
  });

  it("a gateway refund waits for the gateway: it holds the money, changes no charge, and the order is refunded once nothing remains paid", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const charges = await kit.charges(leaseId);
    const orderId = await checkout(tenant, [charges[0].id, charges[1].id]);
    const out = await paid(orderId, 1_516_129);
    const paymentId = out.payment_id!;

    const [first] = await kit.call(cast.staff, "select rentals.request_refund($1, 100000, 'Overcharged', 'gateway', '') as id", [paymentId]);
    expect(await refundRow(first.id)).toMatchObject({ status: "pending", channel: "gateway" });
    // Nothing has moved yet: no ledger row, no charge changed; but 100,000 is held.
    expect(await kit.payment(paymentId)).toMatchObject({ applied: 1_516_129, refunded: 0 });
    expect(await refundable(paymentId)).toBe(1_416_129);
    expect(await ledger(leaseId)).toHaveLength(1);
    await expect(kit.call(cast.admin, "select rentals.request_refund($1, 1416130, 'All of it', 'gateway', '')", [paymentId])).rejects.toThrow(/Up to ₱14,161\.29/);

    // The gateway reports success. Same due date: the advance (after rent in rule-37 order) gives it up first.
    await kit.call("app_rentals", "select rentals.webhook_record('fake', 'evt_refund_1', 'refund.updated', $1::jsonb)", [JSON.stringify({ gateway_refund_id: "ref_none", refund_status: "succeeded" })]);
    expect((await refundRow(first.id)).status).toBe("pending"); // no refund has that gateway id yet
    await kit.call("app_rentals", "select rentals.refund_mark_sent($1)", [first.id]);
    await kit.call("app_rentals", "select rentals.refund_attach_gateway($1, 'ref_first')", [first.id]);
    const [event] = await kit.call<{ out: Out }>("app_rentals", "select rentals.webhook_record('fake', 'evt_refund_2', 'refund.updated', $1::jsonb) as out", [JSON.stringify({ gateway_refund_id: "ref_first", refund_status: "succeeded" })]);
    expect(event.out.result).toBe("refund_succeeded");
    expect((await kit.charges(leaseId)).slice(0, 2).map((charge) => [charge.type, charge.paid, charge.status])).toEqual([
      ["rent", 516_129, "paid"],
      ["advance", 900_000, "partial"],
    ]);
    expect((await order(orderId)).status).toBe("paid");
    // Delivered again under a new event id: the refund is already settled, nothing changes.
    const [again] = await kit.call<{ out: Out }>("app_rentals", "select rentals.webhook_record('fake', 'evt_refund_3', 'refund.updated', $1::jsonb) as out", [JSON.stringify({ gateway_refund_id: "ref_first", refund_status: "succeeded" })]);
    expect(again.out.result).toBe("refund_already_succeeded");
    expect(await kit.payment(paymentId)).toMatchObject({ applied: 1_416_129, refunded: 100_000 });

    // The rest, 1,416,129, by an admin. When it succeeds nothing of the order remains paid.
    const [second] = await kit.call(cast.admin, "select rentals.request_refund($1, 1416129, 'Lease cancelled', 'gateway', '') as id", [paymentId]);
    await kit.call("app_rentals", "select rentals.refund_succeed($1, 'ref_second')", [second.id]);
    expect((await order(orderId)).status).toBe("refunded");
    expect(await kit.payment(paymentId)).toMatchObject({ applied: 0, refunded: 1_516_129 });
    expect(await ledger(leaseId)).toEqual([
      { type: "payment", amount: 1_516_129, direction: "in" },
      { type: "refund", amount: 100_000, direction: "out" },
      { type: "refund", amount: 1_416_129, direction: "out" },
    ]);
    // Succeeding it again does nothing.
    await kit.call("app_rentals", "select rentals.refund_succeed($1, 'ref_second')", [second.id]);
    expect(await ledger(leaseId)).toHaveLength(3);
  });

  it("a refund that fails moves nothing and frees the money it held; only one caller gets to send a refund", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const [rent] = await kit.charges(leaseId);
    const orderId = await checkout(tenant, [rent.id]);
    const out = await paid(orderId, 516_129);
    const [made] = await kit.call(cast.staff, "select rentals.request_refund($1, 500000, 'Paid by mistake', 'gateway', '') as id", [out.payment_id]);
    expect(await refundable(out.payment_id!)).toBe(16_129);
    const claim = () => kit.call<{ claimed: boolean }>("app_rentals", "select rentals.refund_mark_sent($1) as claimed", [made.id]);
    expect((await claim())[0].claimed).toBe(true);
    expect((await claim())[0].claimed).toBe(false);

    // It was sent, so staff cannot settle it; an admin does, after looking at the gateway.
    await expect(kit.call(cast.staff, "select rentals.resolve_refund($1, false, 'Not in the gateway dashboard')", [made.id])).rejects.toThrow(/Only an admin/);
    await expect(kit.call(cast.admin, "select rentals.resolve_refund($1, false, '')", [made.id])).rejects.toThrow(/Write what you found/);
    await kit.call(cast.admin, "select rentals.resolve_refund($1, false, 'Not in the gateway dashboard')", [made.id]);
    expect((await refundRow(made.id)).status).toBe("failed");
    expect(await refundable(out.payment_id!)).toBe(516_129);
    expect((await kit.charges(leaseId))[0]).toMatchObject({ paid: 516_129, status: "paid" });
    expect(await ledger(leaseId)).toHaveLength(1);
    await expect(kit.call(cast.admin, "select rentals.resolve_refund($1, true, 'Changed')", [made.id])).rejects.toThrow(/already failed/);

    // One that was never sent: staff may cancel it, but only an admin may say it went through.
    const [unsent] = await kit.call(cast.staff, "select rentals.request_refund($1, 100, 'Small', 'gateway', '') as id", [out.payment_id]);
    await expect(kit.call(cast.staff, "select rentals.resolve_refund($1, true, 'Seen in the dashboard')", [unsent.id])).rejects.toThrow(/Only an admin/);
    await kit.call(cast.staff, "select rentals.resolve_refund($1, false, 'Not needed after all')", [unsent.id]);
    expect((await refundRow(unsent.id)).status).toBe("failed");
  });

  it("a refund row is never edited or deleted", async () => {
    const { leaseId } = await kit.activeLease();
    const paymentId = await kit.pay(leaseId, 100_000);
    const [made] = await kit.call(cast.staff, "select rentals.request_refund($1, 100, 'Small', 'offline', '') as id", [paymentId]);
    await expect(kit.call("app_rentals", "update rentals.refunds set amount_centavos = 1 where id = $1", [made.id])).rejects.toThrow(/not edited/);
    await expect(db.sql.query("delete from rentals.refunds where id = $1", [made.id])).rejects.toThrow(/append-only/);
  });
});

describe("Row Level Security: orders, order_items, refunds, webhook_events", () => {
  let tenant: { id: string };
  let orderId: string;
  let paymentId: string;

  beforeAll(async () => {
    const made = await kit.activeLease();
    tenant = made.tenant;
    const [rent] = await kit.charges(made.leaseId);
    orderId = await checkout(tenant, [rent.id]);
    paymentId = (await paid(orderId, 516_129)).payment_id!;
    await kit.call(cast.staff, "select rentals.request_refund($1, 100, 'Small', 'offline', '')", [paymentId]);
  });

  const count = async (actor: Actor, table: string, where = "true", params: unknown[] = []) =>
    (await kit.call<{ n: number }>(actor, `select count(*)::int as n from rentals.${table} where ${where}`, params))[0].n;

  it("the payer reads their own order, its lines and their refund, and nobody else's; no webhook events", async () => {
    expect(await count(tenant, "orders", "id = $1", [orderId])).toBe(1);
    expect(await count(tenant, "order_items", "order_id = $1", [orderId])).toBe(1);
    expect(await count(tenant, "refunds", "payment_id = $1", [paymentId])).toBe(1);
    expect(await count(tenant, "orders", "payer_id <> $1", [tenant.id])).toBe(0);
    expect(await count(tenant, "order_items", "order_id <> $1", [orderId])).toBe(0);
    expect(await count(tenant, "refunds", "payment_id <> $1", [paymentId])).toBe(0);
    expect(await count(tenant, "webhook_events")).toBe(0);
  });

  it("another tenant, an employee and a caretaker read none of it", async () => {
    const other = await kit.person();
    for (const actor of [other, cast.tenant, cast.employee, cast.caretaker] as Actor[]) {
      for (const table of ["orders", "order_items", "refunds", "webhook_events"]) expect(await count(actor, table), table).toBe(0);
    }
  });

  it("staff and admin read all of it", async () => {
    for (const actor of [cast.staff, cast.admin] as Actor[]) {
      expect(await count(actor, "orders", "id = $1", [orderId])).toBe(1);
      expect(await count(actor, "order_items", "order_id = $1", [orderId])).toBe(1);
      expect(await count(actor, "refunds", "payment_id = $1", [paymentId])).toBe(1);
      expect(await count(actor, "webhook_events")).toBeGreaterThan(0);
    }
  });

  it("a visitor has no access at all", async () => {
    for (const table of ["orders", "order_items", "refunds", "webhook_events"]) await expect(count("anon", table), table).rejects.toThrow(/permission denied/);
  });

  it("no role writes any of the four tables directly", async () => {
    for (const actor of [tenant, cast.tenant, cast.employee, cast.caretaker, cast.staff, cast.admin] as Actor[]) {
      await expect(kit.call(actor, "insert into rentals.orders (payer_id, purpose, lease_id, total_centavos, expires_at) select payer_id, purpose, lease_id, 1, now() from rentals.orders limit 1")).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "delete from rentals.orders where id = $1", [orderId])).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "insert into rentals.order_items (order_id, charge_id, amount_centavos) select $1, id, 1 from rentals.charges limit 1", [orderId])).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "insert into rentals.refunds (payment_id, amount_centavos, reason, channel) values ($1, 1, 'forged', 'offline')", [paymentId])).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "update rentals.refunds set status = 'succeeded' where payment_id = $1", [paymentId])).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "update rentals.webhook_events set result = 'paid'")).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "delete from rentals.webhook_events")).rejects.toThrow(/permission denied/);
    }
  });
});
