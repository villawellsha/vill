import { hmacHex, sameHex, type CheckoutInput, type GatewayEvent, type PaymentGateway, type RefundResult, type RefundStatus } from "@/lib/payments/gateway";

/**
 * A stand-in for the payment gateway, for tests only. It signs and checks
 * webhooks with HMAC-SHA256 as a real gateway does, hands out made-up ids,
 * and records what it was asked so tests can prove nothing was sent twice.
 */
/** Ids are unique across every fake in a test file, as a real gateway's are. */
let serial = 0;

export function fakeGateway(options: { configured?: boolean; secret?: string } = {}) {
  const secret = options.secret ?? "whsec_test_only";
  const configured = options.configured ?? true;
  const checkouts: CheckoutInput[] = [];
  const expired: string[] = [];
  const refundCalls: { gatewayPaymentId: string; amountCentavos: number; refundId: string }[] = [];
  const refundStatus = new Map<string, RefundStatus>();
  /** What the next refund request answers. */
  const next: { refund: "succeeded" | "pending" | "failed" | "refused" | "unknown" } = { refund: "succeeded" };

  const gateway: PaymentGateway = {
    name: "fake",
    configured,
    notConfiguredReason: configured ? null : "PAYMENT_SECRET_KEY is not set.",
    async createCheckout(input) {
      if (!configured) return { ok: false, reason: "not_configured", detail: "off" };
      checkouts.push(input);
      return { ok: true, reference: `cs_test_${input.orderId}`, url: `https://pay.example.test/checkout/${input.orderId}` };
    },
    async expireCheckout(reference) {
      expired.push(reference);
    },
    verifyWebhook(rawBody, headers) {
      if (!configured) return { ok: false, reason: "not_configured" };
      const given = headers.get("x-fake-signature") ?? "";
      if (!sameHex(given, hmacHex(secret, rawBody))) return { ok: false, reason: "bad_signature" };
      try {
        return { ok: true, event: JSON.parse(rawBody) as GatewayEvent };
      } catch {
        return { ok: false, reason: "unreadable" };
      }
    },
    async refund(input): Promise<RefundResult> {
      if (!configured) return { ok: false, reason: "not_configured", detail: "off" };
      refundCalls.push(input);
      if (next.refund === "refused") return { ok: false, reason: "refused", detail: "HTTP 400" };
      if (next.refund === "unknown") return { ok: false, reason: "unknown", detail: "no answer" };
      serial += 1;
      const gatewayRefundId = `ref_test_${serial}`;
      refundStatus.set(gatewayRefundId, next.refund);
      return { ok: true, gatewayRefundId, status: next.refund };
    },
    async getRefund(gatewayRefundId) {
      const status = refundStatus.get(gatewayRefundId);
      return status ? { ok: true, status } : { ok: false };
    },
  };

  /** A signed delivery, as the gateway would POST it. */
  function delivery(event: GatewayEvent, signWith = secret): Request {
    const body = JSON.stringify(event);
    return new Request("http://localhost/api/webhooks/payments", {
      method: "POST",
      headers: { "content-type": "application/json", "x-fake-signature": hmacHex(signWith, body) },
      body,
    });
  }

  const paidEvent = (eventId: string, orderReference: string, gatewayPaymentId: string, amountCentavos: number, paidAt?: Date): GatewayEvent => ({
    id: eventId,
    type: "payment.paid",
    rawType: "checkout_session.payment.paid",
    payload: { order_reference: orderReference, gateway_payment_id: gatewayPaymentId, amount_centavos: amountCentavos, ...(paidAt ? { paid_at: paidAt.toISOString() } : {}) },
  });

  return { gateway, checkouts, expired, refundCalls, refundStatus, next, delivery, paidEvent, secret };
}
