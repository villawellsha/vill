import { privilegedConfigured, privilegedSql } from "@/lib/db/privileged";
import { siteUrl } from "@/lib/env";
import { getEmailProvider } from "@/lib/notify/email";
import { getPaymentGateway } from "@/lib/payments/gateway";
import { handleWebhook } from "@/lib/payments/webhook";

/**
 * Where the payment gateway reports what happened (rules 31, 32). The only
 * check on the caller is the signature over the body; there is no session.
 * With no payment keys set this answers 503 and accepts nothing.
 */
export async function POST(request: Request): Promise<Response> {
  return handleWebhook(request, {
    gateway: getPaymentGateway(),
    sql: privilegedConfigured() ? () => privilegedSql() : null,
    notify: { email: getEmailProvider(), siteUrl: siteUrl() },
  });
}
