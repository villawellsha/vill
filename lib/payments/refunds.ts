import type { Sql } from "@/lib/db/sql";
import { formatPesos } from "@/lib/money";
import { notify, type NotifyDeps } from "@/lib/notify/notify";
import { notifyOffice } from "@/lib/notify/office";
import type { PaymentGateway } from "./gateway";

/**
 * Sending refunds to the gateway and settling them (rule 36).
 *
 * A refund must never be sent twice. Before the gateway is asked, the refund
 * is marked as sent in its own committed statement; only the caller that
 * marks it may send it. If the gateway then gives no clear answer, the refund
 * stays "sent, no id": it is never sent again by itself, and the office is
 * told to look at the gateway's own records.
 */

export type RefundOutcome = "succeeded" | "failed" | "pending" | "needs_checking" | "gateway_off" | "skipped";

type PendingRefund = {
  id: string;
  amount_centavos: string | number;
  status: string;
  channel: string;
  gateway_refund_id: string | null;
  sent_at: string | Date | null;
  gateway_payment_id: string | null;
};

const READ = `select r.id, r.amount_centavos, r.status, r.channel, r.gateway_refund_id, r.sent_at, p.gateway_payment_id
              from rentals.refunds r join rentals.payments p on p.id = r.payment_id`;

async function settle(sql: Sql, refundId: string, status: "pending" | "succeeded" | "failed"): Promise<RefundOutcome> {
  if (status === "succeeded") await sql.query("select rentals.refund_succeed($1, null)", [refundId]);
  if (status === "failed") await sql.query("select rentals.refund_fail($1, $2)", [refundId, "The gateway reported that the refund failed"]);
  return status;
}

export async function sendRefund(sql: Sql, gateway: PaymentGateway, refundId: string): Promise<RefundOutcome> {
  const [refund] = await sql.query<PendingRefund>(`${READ} where r.id = $1`, [refundId]);
  if (!refund || refund.status !== "pending" || refund.channel !== "gateway") return "skipped";
  if (!gateway.configured) return "gateway_off";

  if (refund.gateway_refund_id) {
    const found = await gateway.getRefund(refund.gateway_refund_id);
    return found.ok ? settle(sql, refund.id, found.status) : "pending";
  }
  if (!refund.gateway_payment_id) return "needs_checking";
  const [claim] = await sql.query<{ claimed: boolean }>("select rentals.refund_mark_sent($1) as claimed", [refund.id]);
  if (!claim?.claimed) return "needs_checking";

  const result = await gateway.refund({ gatewayPaymentId: refund.gateway_payment_id, amountCentavos: Number(refund.amount_centavos), refundId: refund.id });
  if (result.ok) {
    await sql.query("select rentals.refund_attach_gateway($1, $2)", [refund.id, result.gatewayRefundId]);
    return settle(sql, refund.id, result.status);
  }
  if (result.reason === "refused") {
    await sql.query("select rentals.refund_fail($1, $2)", [refund.id, "The gateway refused the refund"]);
    return "failed";
  }
  return "needs_checking";
}

/** Tells the payer (a refund that succeeded) or the office (one that needs a person). Each once. */
export async function tellRefundOutcome(sql: Sql, refundId: string, outcome: RefundOutcome, deps: NotifyDeps): Promise<void> {
  const [refund] = await sql.query<{ id: string; payment_id: string; amount_centavos: string | number; payer_id: string | null; reservation_id: string | null }>(
    "select r.id, r.payment_id, r.amount_centavos, p.payer_id, p.reservation_id from rentals.refunds r join rentals.payments p on p.id = r.payment_id where r.id = $1",
    [refundId],
  );
  if (!refund) return;
  const amount = formatPesos(BigInt(refund.amount_centavos));
  if (outcome === "succeeded" && refund.payer_id) {
    await notify(
      sql,
      {
        userId: refund.payer_id,
        kind: "refund.succeeded",
        title: "A refund was sent to you",
        body: `We refunded ${amount}. Money sent back through the payment gateway can take several days to show in your account.`,
        link: refund.reservation_id ? "/account/bookings" : "/account/payments",
        dedupeKey: `refund:${refund.id}:succeeded`,
      },
      deps,
    );
  }
  if (outcome === "failed" || outcome === "needs_checking" || outcome === "gateway_off") {
    const body =
      outcome === "failed"
        ? `A refund of ${amount} did not go through. Open it to refund another way.`
        : outcome === "needs_checking"
          ? `A refund of ${amount} was sent to the payment gateway, which gave no clear answer. Look it up in the gateway's dashboard, then settle it here. It will not be sent again by itself.`
          : `A refund of ${amount} is waiting, and online payment is switched off on this site. Refund it offline, or set the payment keys.`;
    await notifyOffice(
      sql,
      { kind: `refund.${outcome}`, title: "A refund needs attention", body, link: `/admin/finance/payments/${refund.payment_id}`, dedupeKey: `refund:${refund.id}:${outcome}` },
      deps,
    );
  }
}

/**
 * Scheduled job 3 (SPEC §8.3): refunds still waiting. One never sent is sent;
 * one the gateway has is looked up; one sent with no clear answer is left for
 * a person. Running it again sends nothing twice.
 */
export async function retryPendingRefunds(sql: Sql, gateway: PaymentGateway, deps: NotifyDeps): Promise<Record<RefundOutcome, number>> {
  const counts: Record<RefundOutcome, number> = { succeeded: 0, failed: 0, pending: 0, needs_checking: 0, gateway_off: 0, skipped: 0 };
  const waiting = await sql.query<{ id: string }>("select id from rentals.refunds where status = 'pending' and channel = 'gateway' order by created_at, id limit 200");
  for (const { id } of waiting) {
    const outcome = await sendRefund(sql, gateway, id);
    counts[outcome] += 1;
    await tellRefundOutcome(sql, id, outcome, deps);
  }
  return counts;
}
