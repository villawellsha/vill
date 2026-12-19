import type { Sql } from "@/lib/db/sql";
import { notify, type NotifyDeps } from "@/lib/notify/notify";
import type { PaymentGateway } from "./gateway";

/**
 * Scheduled job 1 (SPEC §8.3, rule 29): unpaid orders past their time expire.
 * The gateway's hosted page for each is closed where the gateway allows it,
 * and the payer is told once. Running it again changes nothing.
 */
export async function expireUnpaidOrders(sql: Sql, now: Date, gateway: PaymentGateway, deps: NotifyDeps): Promise<number> {
  const expired = await sql.query<{ order_id: string; payer_id: string; gateway_reference: string | null; purpose: string }>(
    "select order_id, payer_id, gateway_reference, purpose from rentals.expire_unpaid_orders($1::timestamptz)",
    [now.toISOString()],
  );
  for (const order of expired) {
    if (order.gateway_reference && gateway.configured) await gateway.expireCheckout(order.gateway_reference);
    await notify(
      sql,
      {
        userId: order.payer_id,
        kind: "order.expired",
        title: "Your checkout expired",
        body:
          order.purpose === "holding_fee"
            ? "The payment was not completed in time, so the place is no longer held for you. Nothing was charged. You can book again if it is still available."
            : "The payment was not completed in time. Nothing was charged, and your charges are unchanged. You can start again from your account.",
        link: order.purpose === "holding_fee" ? "/account/bookings" : "/account/payments",
        dedupeKey: `order:${order.order_id}:expired`,
      },
      deps,
    );
  }
  return expired.length;
}
