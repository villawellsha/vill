import "server-only";

import { privilegedConfigured } from "@/lib/db/privileged";
import { getPaymentGateway, type PaymentGateway } from "./gateway";

export type OnlinePayment = { on: true; gateway: PaymentGateway } | { on: false; reason: string };

/**
 * Whether online payment (and online booking) is switched on (SPEC §8.1).
 * It needs the gateway's keys and the privileged database connection the
 * webhook uses. When either is missing the site says online payment is not
 * available and offers the offline ways only.
 */
export function onlinePayment(): OnlinePayment {
  const gateway = getPaymentGateway();
  if (!gateway.configured) return { on: false, reason: gateway.notConfiguredReason ?? "The payment gateway is not set up." };
  if (!privilegedConfigured()) return { on: false, reason: "DATABASE_URL is not set, so a payment could not be confirmed." };
  return { on: true, gateway };
}
