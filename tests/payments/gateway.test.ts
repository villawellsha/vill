import { describe, expect, it } from "vitest";
import { hmacHex, paymentGatewayFrom } from "@/lib/payments/gateway";

const KEYS = { paymentProvider: null, paymentSecretKey: "sk_test_made_up", paymentWebhookSecret: "whsk_made_up" };

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

/** A stand-in for fetch that records what was sent and answers with `reply`. */
function fakeFetch(reply: { status: number; json: unknown } | "throw") {
  const calls: Call[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? "GET", headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (reply === "throw") throw new Error("network down");
    return new Response(JSON.stringify(reply.json), { status: reply.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { impl, calls };
}

const signed = (body: string, secret = KEYS.paymentWebhookSecret, field: "te" | "li" = "te") => {
  const t = "1766102400";
  const signature = hmacHex(secret, `${t}.${body}`);
  return new Headers({ "paymongo-signature": field === "te" ? `t=${t},te=${signature},li=` : `t=${t},te=,li=${signature}` });
};

const paidBody = (amount = 1_516_129) =>
  JSON.stringify({
    data: {
      id: "evt_made_up_1",
      type: "event",
      attributes: {
        type: "checkout_session.payment.paid",
        livemode: false,
        data: {
          id: "cs_made_up_1",
          type: "checkout_session",
          attributes: {
            billing: { name: "Not Kept", email: "not.kept@example.test" },
            payments: [{ id: "pay_made_up_1", type: "payment", attributes: { amount, currency: "PHP", paid_at: 1766102460, source: { last4: "0000" } } }],
          },
        },
      },
    },
  });

describe("SPEC §8.1: with no payment keys, online payment is off and says so", () => {
  it("is off when the secret key, the webhook secret, or both are missing", async () => {
    for (const env of [
      { paymentProvider: null, paymentSecretKey: null, paymentWebhookSecret: null },
      { paymentProvider: "paymongo", paymentSecretKey: null, paymentWebhookSecret: "x" },
      { paymentProvider: "paymongo", paymentSecretKey: "x", paymentWebhookSecret: null },
    ]) {
      const { impl, calls } = fakeFetch({ status: 200, json: {} });
      const gateway = paymentGatewayFrom(env, impl);
      expect(gateway.configured).toBe(false);
      expect(gateway.notConfiguredReason).toMatch(/is not set/);
      expect(await gateway.createCheckout({ orderId: "o", amountCentavos: 100, description: "", lines: [], successUrl: "https://a.test", cancelUrl: "https://a.test" })).toMatchObject({ ok: false, reason: "not_configured" });
      expect(gateway.verifyWebhook(paidBody(), signed(paidBody()))).toEqual({ ok: false, reason: "not_configured" });
      expect(await gateway.refund({ gatewayPaymentId: "pay_1", amountCentavos: 100, refundId: "r" })).toMatchObject({ ok: false, reason: "not_configured" });
      expect(await gateway.getRefund("ref_1")).toEqual({ ok: false });
      // Nothing left this system.
      expect(calls).toEqual([]);
    }
  });

  it("is off for a provider it does not know, and the reason holds no secret", () => {
    const gateway = paymentGatewayFrom({ ...KEYS, paymentProvider: "someone-else" });
    expect(gateway.configured).toBe(false);
    expect(gateway.notConfiguredReason).not.toContain(KEYS.paymentSecretKey);
    expect(gateway.notConfiguredReason).not.toContain(KEYS.paymentWebhookSecret);
  });

  it("is on with both keys; the provider defaults to paymongo", () => {
    expect(paymentGatewayFrom(KEYS).name).toBe("paymongo");
    expect(paymentGatewayFrom(KEYS).configured).toBe(true);
    expect(paymentGatewayFrom({ ...KEYS, paymentProvider: "PayMongo" }).configured).toBe(true);
  });
});

describe("hosted checkout (rule 28: the amount sent to the gateway is the one given by the server)", () => {
  it("asks for a checkout with the order's lines and returns where to send the payer", async () => {
    const { impl, calls } = fakeFetch({ status: 200, json: { data: { id: "cs_made_up_1", attributes: { checkout_url: "https://checkout.example.test/cs_made_up_1" } } } });
    const gateway = paymentGatewayFrom(KEYS, impl);
    const result = await gateway.createCheckout({
      orderId: "11111111-1111-4111-8111-111111111111",
      amountCentavos: 1_516_129,
      description: "Rental charges",
      lines: [
        { name: "Rent: Jan 16, 2027 to Jan 31, 2027", amountCentavos: 516_129 },
        { name: "Advance rent", amountCentavos: 1_000_000 },
      ],
      successUrl: "https://site.example.test/account/orders/1",
      cancelUrl: "https://site.example.test/account/orders/1",
    });
    expect(result).toEqual({ ok: true, reference: "cs_made_up_1", url: "https://checkout.example.test/cs_made_up_1" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.paymongo.com/v1/checkout_sessions");
    expect(calls[0].headers.Authorization).toBe(`Basic ${Buffer.from("sk_test_made_up:").toString("base64")}`);
    const attributes = (calls[0].body as { data: { attributes: Record<string, unknown> } }).data.attributes;
    expect(attributes.line_items).toEqual([
      { name: "Rent: Jan 16, 2027 to Jan 31, 2027", amount: 516_129, currency: "PHP", quantity: 1 },
      { name: "Advance rent", amount: 1_000_000, currency: "PHP", quantity: 1 },
    ]);
    expect(attributes.reference_number).toBe("11111111-1111-4111-8111-111111111111");
  });

  it("says it failed when the gateway refuses, does not answer, or gives no https address", async () => {
    for (const reply of [{ status: 401, json: { errors: [{ detail: "bad key" }] } }, "throw" as const, { status: 200, json: { data: { id: "cs_1", attributes: { checkout_url: "http://plain.example.test" } } } }]) {
      const { impl } = fakeFetch(reply);
      const result = await paymentGatewayFrom(KEYS, impl).createCheckout({ orderId: "o", amountCentavos: 100, description: "", lines: [{ name: "x", amountCentavos: 100 }], successUrl: "https://a.test", cancelUrl: "https://a.test" });
      expect(result.ok).toBe(false);
      // The detail never repeats what the gateway said.
      if (!result.ok) expect(result.detail).not.toContain("bad key");
    }
  });
});

describe("rule 32: a webhook is accepted only if its signature is valid", () => {
  const gateway = paymentGatewayFrom(KEYS);

  it("accepts a body signed with the webhook secret (test or live signature) and keeps only what the rules use", () => {
    for (const field of ["te", "li"] as const) {
      const result = gateway.verifyWebhook(paidBody(), signed(paidBody(), KEYS.paymentWebhookSecret, field));
      expect(result).toEqual({
        ok: true,
        event: {
          id: "evt_made_up_1",
          type: "payment.paid",
          rawType: "checkout_session.payment.paid",
          payload: { order_reference: "cs_made_up_1", gateway_payment_id: "pay_made_up_1", amount_centavos: 1_516_129, paid_at: "2025-12-19T00:01:00.000Z" },
        },
      });
      // No name, email or card detail survives.
      expect(JSON.stringify(result)).not.toMatch(/Not Kept|not\.kept|last4|0000/);
    }
  });

  it("refuses a wrong secret, a changed body, a missing header and a malformed header", () => {
    const body = paidBody();
    expect(gateway.verifyWebhook(body, signed(body, "another-secret"))).toEqual({ ok: false, reason: "bad_signature" });
    // The amount was changed after signing.
    expect(gateway.verifyWebhook(paidBody(1), signed(body))).toEqual({ ok: false, reason: "bad_signature" });
    expect(gateway.verifyWebhook(body, new Headers())).toEqual({ ok: false, reason: "bad_signature" });
    expect(gateway.verifyWebhook(body, new Headers({ "paymongo-signature": "te=abc" }))).toEqual({ ok: false, reason: "bad_signature" });
    expect(gateway.verifyWebhook(body, new Headers({ "paymongo-signature": "t=1766102400,te=,li=" }))).toEqual({ ok: false, reason: "bad_signature" });
    expect(gateway.verifyWebhook(body, new Headers({ "paymongo-signature": "t=1766102400,te=zz,li=" }))).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("a signed body it cannot read is refused; an event type it does not use is ignored", () => {
    expect(gateway.verifyWebhook("not json", signed("not json"))).toEqual({ ok: false, reason: "unreadable" });
    const other = JSON.stringify({ data: { id: "evt_2", attributes: { type: "source.chargeable", data: { id: "src_1", type: "source", attributes: {} } } } });
    expect(gateway.verifyWebhook(other, signed(other))).toEqual({ ok: true, event: { id: "evt_2", type: "ignored", rawType: "source.chargeable", payload: {} } });
    const refund = JSON.stringify({ data: { id: "evt_3", attributes: { type: "payment.refund.updated", data: { id: "ref_1", type: "refund", attributes: { status: "succeeded" } } } } });
    expect(gateway.verifyWebhook(refund, signed(refund))).toEqual({
      ok: true,
      event: { id: "evt_3", type: "refund.updated", rawType: "payment.refund.updated", payload: { gateway_refund_id: "ref_1", refund_status: "succeeded" } },
    });
  });
});

describe("refunds through the gateway", () => {
  it("sends the amount and the gateway's payment id, and reads the status", async () => {
    const { impl, calls } = fakeFetch({ status: 200, json: { data: { id: "ref_made_up_1", attributes: { status: "pending" } } } });
    const result = await paymentGatewayFrom(KEYS, impl).refund({ gatewayPaymentId: "pay_made_up_1", amountCentavos: 100_000, refundId: "22222222-2222-4222-8222-222222222222" });
    expect(result).toEqual({ ok: true, gatewayRefundId: "ref_made_up_1", status: "pending" });
    expect(calls[0].url).toBe("https://api.paymongo.com/v1/refunds");
    expect((calls[0].body as { data: { attributes: Record<string, unknown> } }).data.attributes).toMatchObject({ amount: 100_000, payment_id: "pay_made_up_1" });
  });

  it("tells a refusal (nothing was sent back) from no clear answer (it may have gone through)", async () => {
    const refuse = fakeFetch({ status: 400, json: { errors: [] } });
    expect(await paymentGatewayFrom(KEYS, refuse.impl).refund({ gatewayPaymentId: "p", amountCentavos: 1, refundId: "r" })).toMatchObject({ ok: false, reason: "refused" });
    for (const reply of [{ status: 500, json: {} }, { status: 429, json: {} }, "throw" as const]) {
      const { impl } = fakeFetch(reply);
      expect(await paymentGatewayFrom(KEYS, impl).refund({ gatewayPaymentId: "p", amountCentavos: 1, refundId: "r" })).toMatchObject({ ok: false, reason: "unknown" });
    }
  });

  it("looks a refund up", async () => {
    const { impl } = fakeFetch({ status: 200, json: { data: { id: "ref_1", attributes: { status: "succeeded" } } } });
    expect(await paymentGatewayFrom(KEYS, impl).getRefund("ref_1")).toEqual({ ok: true, status: "succeeded" });
    expect(await paymentGatewayFrom(KEYS, fakeFetch("throw").impl).getRefund("ref_1")).toEqual({ ok: false });
  });
});
