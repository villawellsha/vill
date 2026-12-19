import type { Sql } from "@/lib/db/sql";
import { notify, type NotifyDeps } from "@/lib/notify/notify";
import { notifyOffice } from "@/lib/notify/office";

/**
 * Scheduled job 2 (SPEC §8.3), as far as build step 8 goes: a staff hold
 * past its `hold until` time expires and the place is free again (rules 50
 * and 8). No fee is held yet, so there is nothing to refund; the refunds of
 * rule 34 join this job with build step 13.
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
    if (hold.applicant_id) {
      await notify(
        sql,
        {
          userId: hold.applicant_id,
          kind: "reservation.expired",
          title: "Your hold has expired",
          body: "The place that was held for you is no longer reserved. Contact us if you still want it.",
          link: "/account/bookings",
          dedupeKey,
        },
        deps,
      );
    }
    await notifyOffice(
      sql,
      { kind: "reservation.expired", title: "A hold expired", body: "A hold ran out and the place is available again.", link: "/admin/bookings", dedupeKey },
      deps,
    );
  }
  return expired.length;
}
