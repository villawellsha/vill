import type { Sql } from "@/lib/db/sql";
import { formatManilaDateTime } from "@/lib/dates";
import { formatPesos } from "@/lib/money";
import { notify, type NotifyDeps } from "@/lib/notify/notify";
import { notifyOffice } from "@/lib/notify/office";
import type { GatewayEvent, PaymentGateway } from "./gateway";
import { sendRefund, tellRefundOutcome } from "./refunds";

/**
 * The payment webhook (rules 31 and 32).
 *
 *  1. The gateway must be configured; otherwise 503. Nothing is accepted.
 *  2. The signature is checked over the exact bytes received; a bad one is 401.
 *  3. The event goes to rentals.webhook_record, which stores its id under a
 *     unique constraint and does the work in the same transaction. A second
 *     delivery of the same id answers 200 and changes nothing.
 *  4. Only then are people told. A message that cannot be written does not
 *     undo the payment and does not make the gateway deliver again.
 *
 * Nothing is logged here: not the body, not the signature, not an error.
 */

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY = 1_000_000;

export type WebhookDeps = { gateway: PaymentGateway; sql: (() => Sql) | null; notify: NotifyDeps };

type Outcome = { result: string; order_id?: string; payment_id?: string; refund_id?: string; payer_id?: string; reservation_id?: string; booking_code?: string; hold_until?: string };

const answer = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: NO_STORE });

export async function handleWebhook(request: Request, deps: WebhookDeps): Promise<Response> {
  if (!deps.gateway.configured || !deps.sql) return answer(503, { ok: false, error: "not_configured" });
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return answer(400, { ok: false, error: "unreadable" });
  }
  if (raw.length > MAX_BODY) return answer(413, { ok: false, error: "too_large" });
  const verified = deps.gateway.verifyWebhook(raw, request.headers);
  if (!verified.ok) return answer(verified.reason === "bad_signature" ? 401 : verified.reason === "not_configured" ? 503 : 400, { ok: false, error: verified.reason });

  let sql: Sql;
  let outcome: Outcome;
  try {
    sql = deps.sql();
    outcome = await recordEvent(sql, deps.gateway.name, verified.event);
  } catch {
    // Not counted. The gateway delivers again, and the event id was not kept.
    return answer(500, { ok: false, error: "not_processed" });
  }
  try {
    await afterEvent(sql, deps.gateway, verified.event, outcome, deps.notify);
  } catch {
    // The event is counted; telling people is retried by nobody, and the screens show the truth.
  }
  return answer(200, { ok: true, result: outcome.result });
}

/** Rule 31: counted once. Returns `duplicate` for an event id seen before. */
export async function recordEvent(sql: Sql, provider: string, event: GatewayEvent): Promise<Outcome> {
  const [row] = await sql.query<{ out: Outcome | string }>("select rentals.webhook_record($1, $2, $3, $4::jsonb) as out", [
    provider,
    event.id,
    event.type,
    JSON.stringify({ ...event.payload, raw_type: event.rawType }),
  ]);
  const out = typeof row.out === "string" ? (JSON.parse(row.out) as Outcome) : row.out;
  return out;
}

async function afterEvent(sql: Sql, gateway: PaymentGateway, event: GatewayEvent, outcome: Outcome, deps: NotifyDeps): Promise<void> {
  if (outcome.result === "paid" && outcome.payment_id && outcome.payer_id) {
    const [row] = await sql.query<{ amount_centavos: string | number; number: string | number | null; reservation_id: string | null }>(
      `select p.amount_centavos, p.reservation_id, (select r.number from rentals.receipts r where r.payment_id = p.id) as number
       from rentals.payments p where p.id = $1`,
      [outcome.payment_id],
    );
    if (row && outcome.reservation_id && outcome.booking_code) {
      // Rules 45, 46: the booking is confirmed; its code is on every message about it.
      const receipt = row.number === null ? "" : ` Receipt R-${String(row.number).padStart(6, "0")} is in your account.`;
      const until = outcome.hold_until ? ` The place is held for you until ${formatManilaDateTime(outcome.hold_until)} (Manila time).` : "";
      await notify(
        sql,
        {
          userId: outcome.payer_id,
          kind: "booking.confirmed",
          title: `Booking confirmed: code ${outcome.booking_code}`,
          body: `We received your holding fee of ${formatPesos(BigInt(row.amount_centavos))}. Your booking code is ${outcome.booking_code}.${until} Our staff will contact you about the lease. Keep the code: you give it when you check in.${receipt}`,
          link: "/account/bookings",
          dedupeKey: `payment:${outcome.payment_id}:confirmed`,
        },
        deps,
      );
      await notifyOffice(
        sql,
        {
          kind: "booking.confirmed",
          title: `New online booking: code ${outcome.booking_code}`,
          body: "A holding fee was paid online and the place is held. Review the application and prepare the lease before the hold runs out.",
          link: "/admin/bookings",
          dedupeKey: `reservation:${outcome.reservation_id}:confirmed`,
        },
        deps,
      );
      return;
    }
    if (row) {
      const receipt = row.number === null ? "" : ` Receipt R-${String(row.number).padStart(6, "0")} is in your account.`;
      await notify(
        sql,
        {
          userId: outcome.payer_id,
          kind: "payment.confirmed",
          title: "We received your payment",
          body: `Your online payment of ${formatPesos(BigInt(row.amount_centavos))} was confirmed.${receipt}`,
          link: row.reservation_id ? "/account/bookings" : "/account/payments",
          dedupeKey: `payment:${outcome.payment_id}:confirmed`,
        },
        deps,
      );
    }
    return;
  }
  if (outcome.result === "late_refunded" && outcome.refund_id) {
    if (outcome.payer_id) {
      await notify(
        sql,
        {
          userId: outcome.payer_id,
          kind: "payment.late_refunded",
          title: "Your payment arrived too late and is being returned",
          body: "Your payment reached us after the checkout had closed, so it was not used. We are returning all of it to the card or wallet that paid.",
          link: `/account/orders/${outcome.order_id}`,
          dedupeKey: `payment:${outcome.payment_id}:late`,
        },
        deps,
      );
    }
    const sent = await sendRefund(sql, gateway, outcome.refund_id);
    await tellRefundOutcome(sql, outcome.refund_id, sent, deps);
    return;
  }
  if (outcome.result === "amount_mismatch") {
    await notifyOffice(
      sql,
      {
        kind: "webhook.amount_mismatch",
        title: "An online payment does not match its order",
        body: "The gateway reported a payment whose amount is not the order's total. Nothing was recorded. Look it up in the gateway's dashboard and in Finance, Webhook events.",
        link: "/admin/finance/webhooks",
        dedupeKey: `webhook:${event.id}:mismatch`,
      },
      deps,
    );
    return;
  }
  if ((outcome.result === "refund_succeeded" || outcome.result === "refund_failed") && outcome.refund_id) {
    await tellRefundOutcome(sql, outcome.refund_id, outcome.result === "refund_succeeded" ? "succeeded" : "failed", deps);
  }
}
