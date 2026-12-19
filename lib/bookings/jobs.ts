import type { Sql } from "@/lib/db/sql";
import { formatPesos } from "@/lib/money";
import { notify, type NotifyDeps } from "@/lib/notify/notify";
import { notifyOffice } from "@/lib/notify/office";
import { bookingRefundTotal } from "./refunds";

/**
 * Scheduled job 2 (SPEC §8.3): an active reservation past its `hold until`
 * time expires and the place is free again (rules 50 and 8). Where a holding
 * fee was paid, the database opens the refund due under the reservation's
 * cancellation policy snapshot in the same step (rule 34); job 3, which runs
 * next, sends it to the gateway.
 *
 * Safe to run twice: rentals.expire_holds() only touches holds that are
 * still active, and each message carries a de-duplication key.
 */
export async function expireHolds(sql: Sql, now: Date, deps: NotifyDeps): Promise<number> {
  const expired = await sql.query<{ reservation_id: string; applicant_id: string | null }>(
    "select reservation_id, applicant_id from rentals.expire_holds($1::timestamptz)",
    [now.toISOString()],
  );
  for (const hold of expired) {
    const dedupeKey = `reservation:${hold.reservation_id}:expired`;
    const [fee] = await sql.query<{ fee_centavos: string | number }>("select fee_centavos from rentals.reservations where id = $1", [hold.reservation_id]);
    const paidFee = BigInt(fee?.fee_centavos ?? 0) > BigInt(0);
    const refund = paidFee ? await bookingRefundTotal(sql, hold.reservation_id) : BigInt(0);
    const money = !paidFee
      ? ""
      : refund > BigInt(0)
        ? ` Under the cancellation policy you agreed to, ${formatPesos(refund)} of your holding fee is being returned to the card or wallet that paid.`
        : " Under the cancellation policy you agreed to, none of the holding fee is returned.";
    if (hold.applicant_id) {
      await notify(
        sql,
        {
          userId: hold.applicant_id,
          kind: "reservation.expired",
          title: "Your hold has expired",
          body: `The place that was held for you is no longer reserved.${money} Contact us if you still want it.`,
          link: "/account/bookings",
          dedupeKey,
        },
        deps,
      );
    }
    await notifyOffice(
      sql,
      {
        kind: "reservation.expired",
        title: "A hold expired",
        body: `A hold ran out and the place is available again.${paidFee ? (refund > BigInt(0) ? ` A refund of ${formatPesos(refund)} was opened.` : " No refund is due under its policy.") : ""}`,
        link: "/admin/bookings",
        dedupeKey,
      },
      deps,
    );
  }
  return expired.length;
}
