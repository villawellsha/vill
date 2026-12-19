import "server-only";

import { privilegedConfigured, privilegedSql } from "@/lib/db/privileged";
import { siteUrl } from "@/lib/env";
import { formatPesos } from "@/lib/money";
import { getEmailProvider } from "@/lib/notify/email";
import { getPaymentGateway } from "@/lib/payments/gateway";
import type { ServerSupabase } from "@/lib/supabase/server";
import { sendBookingRefunds } from "./refunds";

/**
 * For Server Actions that end a reservation (cancel, decline, withdraw).
 * The database has already ended it and opened any refund due (rule 34);
 * what is left is outside the database: closing the gateway's hosted
 * checkout page and sending the refund. Neither can undo the action, so
 * nothing here throws.
 */

/** `paidFee`: a holding fee was paid for it (it is active and has a fee). */
export type LiveBooking = { id: string; paidFee: boolean; references: string[] };

/** The live reservations matching a filter, with the hosted checkouts still open for them. Read before ending them. */
export async function liveBookings(supabase: ServerSupabase, by: { reservationId: string } | { applicationId: string }): Promise<LiveBooking[]> {
  const query = supabase.from("reservations").select("id, status, fee_centavos").in("status", ["pending_payment", "active"]);
  const { data: rows } = "reservationId" in by ? await query.eq("id", by.reservationId) : await query.eq("application_id", by.applicationId);
  const found: LiveBooking[] = [];
  for (const row of rows ?? []) {
    const { data: orders } = await supabase.from("orders").select("gateway_reference").eq("reservation_id", row.id).eq("status", "pending");
    found.push({ id: row.id, paidFee: row.status === "active" && row.fee_centavos > 0, references: (orders ?? []).flatMap((order) => (order.gateway_reference ? [order.gateway_reference] : [])) });
  }
  return found;
}

/**
 * After the reservations were ended: close their hosted checkouts and send
 * the refunds. Returns a sentence about the money for the screen; empty when
 * no fee was involved.
 */
export async function settleEndedBookings(bookings: readonly LiveBooking[]): Promise<string> {
  const gateway = getPaymentGateway();
  let total = BigInt(0);
  let known = true;
  let unsent = false;
  for (const booking of bookings) {
    if (gateway.configured) {
      for (const reference of booking.references) {
        try {
          await gateway.expireCheckout(reference);
        } catch {
          // The order is closed in the database; a payment that still arrives is returned in full.
        }
      }
    }
    if (!booking.paidFee) continue;
    if (!privilegedConfigured()) {
      known = false;
      continue;
    }
    try {
      const sent = await sendBookingRefunds(privilegedSql(), gateway, booking.id, { email: getEmailProvider(), siteUrl: siteUrl() });
      total += sent.centavos;
      if (sent.outcomes.some((outcome) => outcome !== "succeeded" && outcome !== "pending")) unsent = true;
    } catch {
      known = false;
    }
  }
  if (!bookings.some((booking) => booking.paidFee)) return "";
  if (!known) return " Any refund due on the holding fee was recorded and is sent by the next scheduled run.";
  if (total === BigInt(0)) return " No refund of the holding fee is due.";
  return unsent
    ? ` A refund of ${formatPesos(total)} of the holding fee was recorded, but it could not be sent to the payment gateway just now. The office has been told.`
    : ` A refund of ${formatPesos(total)} of the holding fee is on its way to the card or wallet that paid.`;
}
