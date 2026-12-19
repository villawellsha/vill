import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/webhooks/payments/route";
import { expireUnpaidOrders } from "@/lib/payments/jobs";
import { retryPendingRefunds, sendRefund } from "@/lib/payments/refunds";
import { handleWebhook } from "@/lib/payments/webhook";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { fakeGateway } from "../helpers/fake-gateway";
import { makeProperty } from "../helpers/inventory";
import { leasing } from "../helpers/leasing";
import { fakeEmail } from "../helpers/people";

let db: TestDb;
let cast: Cast;
let kit: ReturnType<typeof leasing>;
let serial = 0;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  const property = await makeProperty(db, "Test Property A");
  kit = leasing(db, cast, property);
});
afterAll(() => db.close());
afterEach(() => vi.unstubAllEnvs());

const one = async <T>(text: string, params: unknown[] = []) => (await db.sql.query<T>(text, params))[0];
const count = async (text: string, params: unknown[] = []) => (await one<{ n: number }>(`select count(*)::int as n from ${text}`, params)).n;

/** A lease, and an open checkout for January's rent (₱5,161.29) with the fake gateway's reference stored. */
async function openCheckout() {
  const { leaseId, tenant } = await kit.activeLease();
  const [rent] = await kit.charges(leaseId);
  const [row] = await kit.call(tenant as Actor, "select rentals.create_charges_order($1) as id", [[rent.id]]);
  await db.sql.query("select rentals.order_attach_checkout($1, 'fake', $2, $3)", [row.id, `cs_test_${row.id}`, `https://pay.example.test/checkout/${row.id}`]);
  serial += 1;
  return { leaseId, tenant, orderId: row.id, reference: `cs_test_${row.id}`, eventId: `evt_hook_${serial}`, gatewayPaymentId: `pay_hook_${serial}` };
}

const deps = (fake: ReturnType<typeof fakeGateway>, email = fakeEmail()) => ({ gateway: fake.gateway, sql: () => db.sql, notify: { email: email.provider } });

describe("the payment webhook (rules 31, 32)", () => {
  it("with no payment keys it answers 503 and accepts nothing", async () => {
    const off = fakeGateway({ configured: false });
    const on = fakeGateway();
    const made = await openCheckout();
    const response = await handleWebhook(on.delivery(on.paidEvent(made.eventId, made.reference, made.gatewayPaymentId, 516_129)), deps(off));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, error: "not_configured" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await count("rentals.webhook_events where event_id = $1", [made.eventId])).toBe(0);
    expect(await count("rentals.payments where order_id = $1", [made.orderId])).toBe(0);

    // The route itself, with the real environment unset.
    vi.stubEnv("PAYMENT_SECRET_KEY", "");
    vi.stubEnv("PAYMENT_WEBHOOK_SECRET", "");
    vi.stubEnv("DATABASE_URL", "");
    const real = await POST(on.delivery(on.paidEvent(made.eventId, made.reference, made.gatewayPaymentId, 516_129)));
    expect(real.status).toBe(503);
    // Also with the keys set but no database connection for the webhook to use.
    const noDb = await handleWebhook(on.delivery(on.paidEvent(made.eventId, made.reference, made.gatewayPaymentId, 516_129)), { ...deps(on), sql: null });
    expect(noDb.status).toBe(503);
  });

  it("rule 32: a delivery with a wrong signature, or a body changed after signing, is refused and nothing is stored", async () => {
    const fake = fakeGateway();
    const made = await openCheckout();
    const event = fake.paidEvent(made.eventId, made.reference, made.gatewayPaymentId, 516_129);
    const forged = await handleWebhook(fake.delivery(event, "not-the-secret"), deps(fake));
    expect(forged.status).toBe(401);
    expect(await forged.json()).toEqual({ ok: false, error: "bad_signature" });
    const signedRequest = fake.delivery(event);
    const tampered = new Request(signedRequest.url, { method: "POST", headers: signedRequest.headers, body: JSON.stringify({ ...event, payload: { ...event.payload, amount_centavos: 1 } }) });
    expect((await handleWebhook(tampered, deps(fake))).status).toBe(401);
    const unsigned = new Request(signedRequest.url, { method: "POST", body: JSON.stringify(event) });
    expect((await handleWebhook(unsigned, deps(fake))).status).toBe(401);
    expect(await count("rentals.webhook_events where event_id = $1", [made.eventId])).toBe(0);
    expect(await count("rentals.payments where order_id = $1", [made.orderId])).toBe(0);
    expect((await kit.charges(made.leaseId))[0].status).toBe("unpaid");
  });

  it("rule 31: the same webhook delivered three times counts once, and the payer is told once", async () => {
    const fake = fakeGateway();
    const email = fakeEmail();
    const made = await openCheckout();
    const event = fake.paidEvent(made.eventId, made.reference, made.gatewayPaymentId, 516_129);
    const results: unknown[] = [];
    for (let delivery = 0; delivery < 3; delivery += 1) {
      const response = await handleWebhook(fake.delivery(event), deps(fake, email));
      expect(response.status).toBe(200);
      results.push(await response.json());
    }
    expect(results).toEqual([
      { ok: true, result: "paid" },
      { ok: true, result: "duplicate" },
      { ok: true, result: "duplicate" },
    ]);
    expect(await count("rentals.payments where order_id = $1", [made.orderId])).toBe(1);
    const payment = await one<{ id: string; amount: number; applied: number; status: string }>(
      "select id, amount_centavos::int as amount, applied_centavos::int as applied, status from rentals.payments where order_id = $1",
      [made.orderId],
    );
    expect(payment).toMatchObject({ amount: 516_129, applied: 516_129, status: "confirmed" });
    expect(await count("rentals.receipts where payment_id = $1", [payment.id])).toBe(1);
    expect(await count("rentals.ledger_entries where payment_id = $1", [payment.id])).toBe(1);
    expect((await kit.charges(made.leaseId))[0]).toMatchObject({ paid: 516_129, status: "paid" });
    expect(await one("select status from rentals.orders where id = $1", [made.orderId])).toEqual({ status: "paid" });
    const told = await db.sql.query<{ body: string }>("select body from rentals.notifications where user_id = $1 and kind = 'payment.confirmed'", [made.tenant.id]);
    expect(told).toHaveLength(1);
    expect(told[0].body).toMatch(/₱5,161\.29 was confirmed\. Receipt R-\d{6} is in your account\./);
    // What is kept of the event: ids, the amount and the type. Nothing else.
    const stored = await one<{ payload: Record<string, unknown> }>("select payload from rentals.webhook_events where event_id = $1", [made.eventId]);
    expect(Object.keys(stored.payload).sort()).toEqual(["amount_centavos", "gateway_payment_id", "order_reference", "raw_type"]);
  });

  it("the amount counted is the order's own total; a delivery reporting another amount records nothing and the office is told", async () => {
    const fake = fakeGateway();
    const made = await openCheckout();
    const response = await handleWebhook(fake.delivery(fake.paidEvent(made.eventId, made.reference, made.gatewayPaymentId, 100)), deps(fake));
    expect(await response.json()).toEqual({ ok: true, result: "amount_mismatch" });
    expect(await count("rentals.payments where order_id = $1", [made.orderId])).toBe(0);
    expect(await count("rentals.notifications where kind = 'webhook.amount_mismatch' and user_id = $1 and dedupe_key = $2", [cast.staff.id, `webhook:${made.eventId}:mismatch`])).toBe(1);
  });

  it("when the database cannot do the work the answer is 500 and the event id is not kept, so the next delivery is processed", async () => {
    const fake = fakeGateway();
    const made = await openCheckout();
    const event = fake.paidEvent(made.eventId, made.reference, made.gatewayPaymentId, 516_129);
    const broken = { ...deps(fake), sql: () => ({ query: async () => Promise.reject(new Error("connection lost")), tx: db.sql.tx }) };
    const failed = await handleWebhook(fake.delivery(event), broken);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ ok: false, error: "not_processed" });
    expect(await count("rentals.webhook_events where event_id = $1", [made.eventId])).toBe(0);
    const retried = await handleWebhook(fake.delivery(event), deps(fake));
    expect(await retried.json()).toEqual({ ok: true, result: "paid" });
  });

  it("rule 29: a payment for an expired checkout is returned through the gateway at once, and both sides are told", async () => {
    const fake = fakeGateway();
    const made = await openCheckout();
    expect(await expireUnpaidOrders(db.sql, new Date(Date.now() + 31 * 60_000), fake.gateway, { email: fakeEmail().provider })).toBeGreaterThanOrEqual(1);
    expect(fake.expired).toContain(made.reference);
    expect(await count("rentals.notifications where user_id = $1 and kind = 'order.expired'", [made.tenant.id])).toBe(1);
    // The job run again: nothing more expires, nobody is told twice.
    await expireUnpaidOrders(db.sql, new Date(Date.now() + 31 * 60_000), fake.gateway, { email: fakeEmail().provider });
    expect(await count("rentals.notifications where user_id = $1 and kind = 'order.expired'", [made.tenant.id])).toBe(1);

    const response = await handleWebhook(fake.delivery(fake.paidEvent(made.eventId, made.reference, made.gatewayPaymentId, 516_129)), deps(fake));
    expect(await response.json()).toEqual({ ok: true, result: "late_refunded" });
    expect(fake.refundCalls).toEqual([{ gatewayPaymentId: made.gatewayPaymentId, amountCentavos: 516_129, refundId: expect.any(String) }]);
    const refund = await one<{ status: string; gateway_refund_id: string }>("select r.status, r.gateway_refund_id from rentals.refunds r join rentals.payments p on p.id = r.payment_id where p.order_id = $1", [made.orderId]);
    expect(refund.status).toBe("succeeded");
    expect(refund.gateway_refund_id).toMatch(/^ref_test_/);
    expect((await kit.charges(made.leaseId))[0]).toMatchObject({ paid: 0, status: "unpaid" });
    expect(await count("rentals.notifications where user_id = $1 and kind = 'payment.late_refunded'", [made.tenant.id])).toBe(1);
    expect(await count("rentals.notifications where user_id = $1 and kind = 'refund.succeeded'", [made.tenant.id])).toBe(1);
  });
});

describe("sending refunds to the gateway: never twice", () => {
  async function paidOnline(fake: ReturnType<typeof fakeGateway>) {
    const made = await openCheckout();
    await handleWebhook(fake.delivery(fake.paidEvent(made.eventId, made.reference, made.gatewayPaymentId, 516_129)), deps(fake));
    const payment = await one<{ id: string }>("select id from rentals.payments where order_id = $1", [made.orderId]);
    const ask = async (amount: number) => (await kit.call(cast.staff, "select rentals.request_refund($1, $2, 'Asked by the tenant', 'gateway', '') as id", [payment.id, amount]))[0].id;
    return { ...made, paymentId: payment.id, ask };
  }
  const status = async (refundId: string) => (await one<{ status: string }>("select status from rentals.refunds where id = $1", [refundId])).status;

  it("a refund the gateway completes at once is settled; sending it again does nothing", async () => {
    const fake = fakeGateway();
    const made = await paidOnline(fake);
    const refundId = await made.ask(100_000);
    expect(await sendRefund(db.sql, fake.gateway, refundId)).toBe("succeeded");
    expect(await sendRefund(db.sql, fake.gateway, refundId)).toBe("skipped");
    expect(fake.refundCalls).toHaveLength(1);
    expect(fake.refundCalls[0]).toMatchObject({ gatewayPaymentId: made.gatewayPaymentId, amountCentavos: 100_000, refundId });
    // 516,129 − 100,000 = 416,129 still on January's rent.
    expect((await kit.charges(made.leaseId))[0]).toMatchObject({ paid: 416_129, status: "partial" });
  });

  it("a refund the gateway has not finished is looked up by the scheduled job, which never asks for it again", async () => {
    const fake = fakeGateway();
    const email = fakeEmail();
    const made = await paidOnline(fake);
    fake.next.refund = "pending";
    const refundId = await made.ask(50_000);
    expect(await sendRefund(db.sql, fake.gateway, refundId)).toBe("pending");
    await retryPendingRefunds(db.sql, fake.gateway, { email: email.provider });
    await retryPendingRefunds(db.sql, fake.gateway, { email: email.provider });
    expect(await status(refundId)).toBe("pending");
    expect(fake.refundCalls).toHaveLength(1);
    // The gateway finishes it; the next run settles it, and a further run changes nothing.
    for (const key of fake.refundStatus.keys()) fake.refundStatus.set(key, "succeeded");
    await retryPendingRefunds(db.sql, fake.gateway, { email: email.provider });
    await retryPendingRefunds(db.sql, fake.gateway, { email: email.provider });
    expect(await status(refundId)).toBe("succeeded");
    expect(fake.refundCalls).toHaveLength(1);
    expect(await count("rentals.ledger_entries where refund_id = $1", [refundId])).toBe(1);
    expect(await count("rentals.notifications where user_id = $1 and dedupe_key = $2", [made.tenant.id, `refund:${refundId}:succeeded`])).toBe(1);
  });

  it("a refund never sent is sent by the scheduled job, once", async () => {
    const fake = fakeGateway();
    const made = await paidOnline(fake);
    const refundId = await made.ask(10_000);
    const counts = await retryPendingRefunds(db.sql, fake.gateway, { email: fakeEmail().provider });
    expect(counts.succeeded).toBeGreaterThanOrEqual(1);
    await retryPendingRefunds(db.sql, fake.gateway, { email: fakeEmail().provider });
    expect(await status(refundId)).toBe("succeeded");
    expect(fake.refundCalls.filter((call) => call.refundId === refundId)).toHaveLength(1);
  });

  it("no clear answer from the gateway: the refund is not sent again by itself, and the office is told once to check", async () => {
    const fake = fakeGateway();
    const email = fakeEmail();
    const made = await paidOnline(fake);
    fake.next.refund = "unknown";
    const refundId = await made.ask(20_000);
    expect(await sendRefund(db.sql, fake.gateway, refundId)).toBe("needs_checking");
    fake.next.refund = "succeeded";
    await retryPendingRefunds(db.sql, fake.gateway, { email: email.provider });
    await retryPendingRefunds(db.sql, fake.gateway, { email: email.provider });
    expect(fake.refundCalls.filter((call) => call.refundId === refundId)).toHaveLength(1);
    expect(await status(refundId)).toBe("pending");
    expect(await count("rentals.notifications where user_id = $1 and dedupe_key = $2", [cast.admin.id, `refund:${refundId}:needs_checking`])).toBe(1);
    expect((await kit.charges(made.leaseId))[0]).toMatchObject({ paid: 516_129, status: "paid" });
  });

  it("a refund the gateway refuses is marked failed and nothing is taken off the charge", async () => {
    const fake = fakeGateway();
    const made = await paidOnline(fake);
    fake.next.refund = "refused";
    const refundId = await made.ask(30_000);
    expect(await sendRefund(db.sql, fake.gateway, refundId)).toBe("failed");
    expect(await status(refundId)).toBe("failed");
    expect((await kit.charges(made.leaseId))[0]).toMatchObject({ paid: 516_129, status: "paid" });
    expect(await count("rentals.ledger_entries where refund_id = $1", [refundId])).toBe(0);
  });

  it("with the gateway switched off nothing is sent and the refund stays waiting", async () => {
    const fake = fakeGateway();
    const made = await paidOnline(fake);
    const refundId = await made.ask(5_000);
    const off = fakeGateway({ configured: false });
    expect(await sendRefund(db.sql, off.gateway, refundId)).toBe("gateway_off");
    expect(off.refundCalls).toEqual([]);
    expect(await status(refundId)).toBe("pending");
  });
});
