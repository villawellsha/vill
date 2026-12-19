import { createHmac, timingSafeEqual } from "node:crypto";
import { serverEnv, type ServerEnv } from "@/lib/env";

/**
 * The one place this system talks to a payment gateway (SPEC §2, §12.1).
 * Everything else is written against this interface, so the provider can be
 * swapped and tests can use a fake.
 *
 * With PAYMENT_SECRET_KEY or PAYMENT_WEBHOOK_SECRET unset the gateway is
 * "not configured": it starts no checkout, accepts no webhook and sends no
 * refund, and says so. The app never pretends a payment happened.
 *
 * Card details never reach this system: the payer types them on the
 * gateway's own hosted page. Nothing here is logged: not a key, not a
 * request or response body, not a signature.
 */

export type CheckoutInput = {
  /** Our order id; sent as the reference so the gateway's records can be matched to ours. */
  orderId: string;
  /** From the database, never from the browser (rule 28). */
  amountCentavos: number;
  description: string;
  lines: readonly { name: string; amountCentavos: number }[];
  /** Where the payer lands afterwards. Neither page marks anything paid (rule 32). */
  successUrl: string;
  cancelUrl: string;
};

export type CheckoutResult =
  | { ok: true; reference: string; url: string }
  | { ok: false; reason: "not_configured" | "failed"; detail: string };

/** A verified event, reduced to what the rules use. No card data, no personal data. */
export type GatewayEvent = {
  id: string;
  type: "payment.paid" | "refund.updated" | "ignored";
  /** The gateway's own name for the event, kept for the finance console. */
  rawType: string;
  payload: {
    order_reference?: string;
    gateway_payment_id?: string;
    amount_centavos?: number;
    paid_at?: string;
    gateway_refund_id?: string;
    refund_status?: RefundStatus;
  };
};

export type VerifyResult = { ok: true; event: GatewayEvent } | { ok: false; reason: "not_configured" | "bad_signature" | "unreadable" };

export type RefundStatus = "pending" | "succeeded" | "failed";

export type RefundResult =
  /** The gateway accepted the request and gave it an id. */
  | { ok: true; gatewayRefundId: string; status: RefundStatus }
  /** The gateway answered and refused it. Nothing was sent back. */
  | { ok: false; reason: "refused"; detail: string }
  /** No clear answer (network, timeout, server error). It may or may not have gone through. */
  | { ok: false; reason: "unknown" | "not_configured"; detail: string };

export type RefundLookup = { ok: true; status: RefundStatus } | { ok: false };

export interface PaymentGateway {
  readonly name: string;
  readonly configured: boolean;
  /** Why online payment is off, in plain words; null when it is on. Never holds a secret. */
  readonly notConfiguredReason: string | null;
  createCheckout(input: CheckoutInput): Promise<CheckoutResult>;
  /** Best effort: close a hosted checkout that should no longer be paid. */
  expireCheckout(reference: string): Promise<void>;
  /** Checks the signature over the exact bytes received, then reads the event. */
  verifyWebhook(rawBody: string, headers: Headers): VerifyResult;
  refund(input: { gatewayPaymentId: string; amountCentavos: number; refundId: string }): Promise<RefundResult>;
  getRefund(gatewayRefundId: string): Promise<RefundLookup>;
}

function notConfigured(reason: string): PaymentGateway {
  return {
    name: "none",
    configured: false,
    notConfiguredReason: reason,
    async createCheckout() {
      return { ok: false, reason: "not_configured", detail: reason };
    },
    async expireCheckout() {},
    verifyWebhook() {
      return { ok: false, reason: "not_configured" };
    },
    async refund() {
      return { ok: false, reason: "not_configured", detail: reason };
    },
    async getRefund() {
      return { ok: false };
    },
  };
}

/** Constant-time comparison of two hex strings. */
export function sameHex(a: string, b: string): boolean {
  if (!/^[0-9a-f]+$/i.test(a) || !/^[0-9a-f]+$/i.test(b) || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

export function hmacHex(secret: string, message: string): string {
  return createHmac("sha256", secret).update(message, "utf8").digest("hex");
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

/**
 * PayMongo, over its HTTP API: Checkout Sessions for the hosted page,
 * Refunds, and webhooks signed with HMAC-SHA256.
 *
 * The signature header is "t=<unix time>,te=<test signature>,li=<live
 * signature>"; the signed text is "<t>.<raw body>". A delivery is accepted
 * when either signature matches. An old delivery replayed later still has a
 * valid signature; it does no harm, because each event id is counted once
 * (rule 31).
 */
const PAYMONGO_API = "https://api.paymongo.com/v1";

/** The ways to pay offered on the hosted page. Owner to confirm (SPEC §11, item 9). */
const PAYMONGO_METHODS = ["gcash", "paymaya", "card"] as const;

function paymongo(secretKey: string, webhookSecret: string, fetchImpl: typeof fetch): PaymentGateway {
  const authorization = `Basic ${Buffer.from(`${secretKey}:`).toString("base64")}`;

  async function call(method: "GET" | "POST", path: string, attributes?: Record<string, unknown>) {
    const response = await fetchImpl(`${PAYMONGO_API}${path}`, {
      method,
      headers: { Authorization: authorization, "Content-Type": "application/json", Accept: "application/json" },
      body: attributes ? JSON.stringify({ data: { attributes } }) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const body = record(await response.json().catch(() => null));
    return { status: response.status, ok: response.ok, data: record(body?.data) };
  }

  const refundStatus = (value: unknown): RefundStatus => (value === "succeeded" ? "succeeded" : value === "failed" ? "failed" : "pending");

  return {
    name: "paymongo",
    configured: true,
    notConfiguredReason: null,

    async createCheckout(input) {
      try {
        const result = await call("POST", "/checkout_sessions", {
          line_items: input.lines.map((line) => ({ name: line.name.slice(0, 250), amount: line.amountCentavos, currency: "PHP", quantity: 1 })),
          payment_method_types: PAYMONGO_METHODS,
          description: input.description.slice(0, 250),
          reference_number: input.orderId,
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
          send_email_receipt: false,
          show_description: true,
          show_line_items: true,
        });
        const reference = text(result.data?.id);
        const url = text(record(result.data?.attributes)?.checkout_url);
        if (!result.ok || !reference || !url || !url.startsWith("https://")) return { ok: false, reason: "failed", detail: `HTTP ${result.status}` };
        return { ok: true, reference, url };
      } catch {
        return { ok: false, reason: "failed", detail: "no answer" };
      }
    },

    async expireCheckout(reference) {
      try {
        await call("POST", `/checkout_sessions/${encodeURIComponent(reference)}/expire`);
      } catch {
        // Best effort. A payment that still arrives for a closed order is refunded by rule.
      }
    },

    verifyWebhook(rawBody, headers) {
      const header = headers.get("paymongo-signature") ?? "";
      const parts = new Map(
        header.split(",").map((part) => {
          const [key, ...rest] = part.trim().split("=");
          return [key, rest.join("=")] as const;
        }),
      );
      const timestamp = parts.get("t") ?? "";
      if (!/^\d{1,15}$/.test(timestamp)) return { ok: false, reason: "bad_signature" };
      const expected = hmacHex(webhookSecret, `${timestamp}.${rawBody}`);
      const given = [parts.get("li"), parts.get("te")].filter((value): value is string => Boolean(value));
      if (!given.some((signature) => sameHex(signature, expected))) return { ok: false, reason: "bad_signature" };

      let body: Record<string, unknown> | null;
      try {
        body = record(JSON.parse(rawBody));
      } catch {
        return { ok: false, reason: "unreadable" };
      }
      const data = record(body?.data);
      const attributes = record(data?.attributes);
      const id = text(data?.id);
      const rawType = text(attributes?.type);
      if (!id || !rawType) return { ok: false, reason: "unreadable" };
      const resource = record(attributes?.data);
      const resourceAttributes = record(resource?.attributes);

      if (rawType === "checkout_session.payment.paid") {
        const payments = Array.isArray(resourceAttributes?.payments) ? resourceAttributes.payments : [];
        const payment = record(payments[0]);
        const paymentAttributes = record(payment?.attributes);
        const amount = paymentAttributes?.amount;
        const paidAt = paymentAttributes?.paid_at;
        const orderReference = text(resource?.id);
        const gatewayPaymentId = text(payment?.id);
        if (!orderReference || !gatewayPaymentId || typeof amount !== "number" || !Number.isSafeInteger(amount)) return { ok: false, reason: "unreadable" };
        return {
          ok: true,
          event: {
            id,
            type: "payment.paid",
            rawType,
            payload: {
              order_reference: orderReference,
              gateway_payment_id: gatewayPaymentId,
              amount_centavos: amount,
              ...(typeof paidAt === "number" && Number.isFinite(paidAt) ? { paid_at: new Date(paidAt * 1000).toISOString() } : {}),
            },
          },
        };
      }
      if (text(resource?.type) === "refund" || rawType === "payment.refund.updated") {
        const gatewayRefundId = text(resource?.id);
        if (gatewayRefundId) {
          return { ok: true, event: { id, type: "refund.updated", rawType, payload: { gateway_refund_id: gatewayRefundId, refund_status: refundStatus(resourceAttributes?.status) } } };
        }
      }
      return { ok: true, event: { id, type: "ignored", rawType, payload: {} } };
    },

    async refund(input) {
      try {
        const result = await call("POST", "/refunds", {
          amount: input.amountCentavos,
          payment_id: input.gatewayPaymentId,
          reason: "others",
          notes: `Refund ${input.refundId}`,
          metadata: { refund_id: input.refundId },
        });
        const gatewayRefundId = text(result.data?.id);
        if (result.ok && gatewayRefundId) return { ok: true, gatewayRefundId, status: refundStatus(record(result.data?.attributes)?.status) };
        if (result.status >= 400 && result.status < 500 && result.status !== 408 && result.status !== 429) {
          return { ok: false, reason: "refused", detail: `HTTP ${result.status}` };
        }
        return { ok: false, reason: "unknown", detail: `HTTP ${result.status}` };
      } catch {
        return { ok: false, reason: "unknown", detail: "no answer" };
      }
    },

    async getRefund(gatewayRefundId) {
      try {
        const result = await call("GET", `/refunds/${encodeURIComponent(gatewayRefundId)}`);
        if (!result.ok || !result.data) return { ok: false };
        return { ok: true, status: refundStatus(record(result.data.attributes)?.status) };
      } catch {
        return { ok: false };
      }
    },
  };
}

export function paymentGatewayFrom(
  env: Pick<ServerEnv, "paymentProvider" | "paymentSecretKey" | "paymentWebhookSecret">,
  fetchImpl: typeof fetch = fetch,
): PaymentGateway {
  const provider = (env.paymentProvider ?? "paymongo").toLowerCase();
  if (!env.paymentSecretKey) return notConfigured("PAYMENT_SECRET_KEY is not set.");
  if (!env.paymentWebhookSecret) return notConfigured("PAYMENT_WEBHOOK_SECRET is not set.");
  if (provider !== "paymongo") return notConfigured("PAYMENT_PROVIDER names a provider this site does not know. Use paymongo.");
  return paymongo(env.paymentSecretKey, env.paymentWebhookSecret, fetchImpl);
}

export function getPaymentGateway(): PaymentGateway {
  return paymentGatewayFrom(serverEnv());
}
