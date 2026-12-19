import type { Sql } from "@/lib/db/sql";
import type { NotifyDeps } from "@/lib/notify/notify";
import type { PaymentGateway } from "@/lib/payments/gateway";
import { sendRefund, tellRefundOutcome, type RefundOutcome } from "@/lib/payments/refunds";

/**
 * Rule 34. When a reservation with a paid holding fee ends, the database
 * opens the refund due in the same transaction (rentals.reservation_close).
 * This sends those refunds to the gateway straight away and tells the people
 * concerned. One that cannot be sent now stays `pending`, and scheduled job 3
 * sends it; nothing here can send a refund twice (see lib/payments/refunds).
 */
export type BookingRefunds = { centavos: bigint; outcomes: RefundOutcome[] };

/** The automatic refunds opened for a reservation, whatever their status. In centavos. */
export async function bookingRefundTotal(sql: Sql, reservationId: string): Promise<bigint> {
  const [row] = await sql.query<{ total: string | number }>(
    `select coalesce(sum(r.amount_centavos), 0) as total
     from rentals.refunds r join rentals.payments p on p.id = r.payment_id
     where p.reservation_id = $1 and r.automatic and r.status in ('pending', 'succeeded')
       and r.reason like 'Booking %'`,
    [reservationId],
  );
  return BigInt(row?.total ?? 0);
}

export async function sendBookingRefunds(sql: Sql, gateway: PaymentGateway, reservationId: string, deps: NotifyDeps): Promise<BookingRefunds> {
  const waiting = await sql.query<{ id: string }>(
    `select r.id
     from rentals.refunds r join rentals.payments p on p.id = r.payment_id
     where p.reservation_id = $1 and r.automatic and r.status = 'pending' and r.channel = 'gateway' and r.sent_at is null
     order by r.created_at, r.id`,
    [reservationId],
  );
  const outcomes: RefundOutcome[] = [];
  for (const { id } of waiting) {
    let outcome: RefundOutcome;
    try {
      outcome = await sendRefund(sql, gateway, id);
    } catch {
      outcome = "needs_checking";
    }
    outcomes.push(outcome);
    await tellRefundOutcome(sql, id, outcome, deps);
  }
  return { centavos: await bookingRefundTotal(sql, reservationId), outcomes };
}
