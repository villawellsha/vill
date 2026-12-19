"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/lib/auth/form-state";
import { officeStaff, signedIn } from "@/lib/auth/guards";
import { readAmount, tickedCharges } from "@/lib/billing/forms";
import { privilegedSql } from "@/lib/db/privileged";
import { siteUrl } from "@/lib/env";
import { formReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { formatPesos } from "@/lib/money";
import { getEmailProvider } from "@/lib/notify/email";
import { onlinePayment } from "./availability";
import { sendRefund, tellRefundOutcome, type RefundOutcome } from "./refunds";

/**
 * Online payment and refunds (rules 28, 29, 32, 36). The browser sends which
 * charges; every amount is read from the database. Nothing here marks a
 * payment as received: only the gateway's signed webhook does.
 */

const OFF = "Online payment is not available on this site. Pay by one of the offline ways shown on this page.";

/** A tenant starts paying charges online: an order, then the gateway's hosted page. */
export async function startChargesCheckoutAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const ticked = tickedCharges(formData);
  if (ticked.length === 0) return { ok: false, message: "Tick at least one charge to pay." };
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const online = onlinePayment();
  if (!online.on) return { ok: false, message: OFF };

  // Checkouts this person left open: they are cancelled by the new order, so their hosted pages are closed too.
  const { data: stale } = await who.supabase.from("orders").select("gateway_reference").eq("payer_id", who.viewer.id).eq("purpose", "charges").eq("status", "pending");

  const { data: orderId, error } = await who.supabase.rpc("create_charges_order", { p_charge_ids: ticked });
  if (error || !orderId) return { ok: false, message: dbMessage(error ?? {}, "The payment could not be started. Nothing was charged.") };
  const [{ data: order }, { data: items }] = await Promise.all([
    who.supabase.from("orders").select("id, total_centavos").eq("id", orderId).maybeSingle(),
    who.supabase.from("order_items").select("description, amount_centavos").eq("order_id", orderId).order("created_at"),
  ]);
  const failed = async (): Promise<FormState> => {
    await who.supabase.rpc("cancel_order", { p_order_id: orderId });
    refresh();
    return { ok: false, message: "The payment page could not be opened. Nothing was charged. Try again in a minute, or pay by one of the offline ways." };
  };
  if (!order || !items || items.length === 0) return failed();

  const checkout = await online.gateway.createCheckout({
    orderId: order.id,
    amountCentavos: order.total_centavos,
    description: "Rental charges",
    lines: items.map((item) => ({ name: item.description || "Rental charge", amountCentavos: item.amount_centavos })),
    successUrl: `${siteUrl()}/account/orders/${order.id}`,
    cancelUrl: `${siteUrl()}/account/orders/${order.id}`,
  });
  if (!checkout.ok) return failed();
  try {
    await privilegedSql().query("select rentals.order_attach_checkout($1, $2, $3, $4)", [order.id, online.gateway.name, checkout.reference, checkout.url]);
  } catch {
    await online.gateway.expireCheckout(checkout.reference);
    return failed();
  }
  for (const old of stale ?? []) {
    if (old.gateway_reference) await online.gateway.expireCheckout(old.gateway_reference);
  }
  redirect(checkout.url);
}

export async function cancelOrderAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const orderId = form.id("order_id");
  if (!orderId) return { ok: false, message: "That checkout could not be found." };
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const { data: order } = await who.supabase.from("orders").select("gateway_reference").eq("id", orderId).maybeSingle();
  const { error } = await who.supabase.rpc("cancel_order", { p_order_id: orderId });
  if (error) return { ok: false, message: dbMessage(error, "The checkout was not cancelled.") };
  const online = onlinePayment();
  if (online.on && order?.gateway_reference) await online.gateway.expireCheckout(order.gateway_reference);
  refresh();
  return { ok: true, message: "Cancelled. Nothing was charged." };
}

const REFUND_MESSAGES: Record<RefundOutcome, string> = {
  succeeded: "Refunded. The ledger and the charges were updated.",
  pending: "The refund was sent to the payment gateway. It is counted when the gateway confirms it; the daily scheduled run checks.",
  failed: "The payment gateway refused the refund. Nothing was sent back. Refund it offline, or try again.",
  needs_checking: "The payment gateway gave no clear answer. Look this refund up in the gateway's dashboard, then settle it below. It will not be sent again by itself.",
  gateway_off: "The refund is saved as waiting, but online payment is switched off on this site, so nothing was sent. Set the payment keys, or cancel it and refund offline.",
  skipped: "Nothing was sent.",
};

/** Staff refund all or part of a confirmed payment. */
export async function requestRefundAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const paymentId = form.id("payment_id");
  const amount = readAmount(form, "amount", "Enter the amount to refund.");
  const channel = form.choice("channel", ["gateway", "offline"] as const, "Choose how the money goes back.");
  const reason = form.text("reason", { required: "Give a reason.", max: 500 });
  const reference = form.text("reference", { max: 100 });
  if (reason !== "" && reason.length < 3) form.errors.reason = "Give a reason.";
  if (!form.ok || amount === null || !channel) return form.failed("Nothing was refunded. Fix the marked fields and try again.");
  if (!paymentId) return { ok: false, message: "That payment could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };

  const { data: refundId, error } = await who.supabase.rpc("request_refund", {
    p_payment_id: paymentId,
    p_amount_centavos: amount,
    p_reason: reason,
    p_channel: channel,
    p_reference: reference,
  });
  if (error || !refundId) return { ok: false, message: dbMessage(error ?? {}, "Nothing was refunded."), values: form.values };

  let outcome: RefundOutcome = "succeeded";
  if (channel === "gateway") {
    const online = onlinePayment();
    if (!online.on) outcome = "gateway_off";
    else {
      try {
        outcome = await sendRefund(privilegedSql(), online.gateway, refundId);
      } catch {
        outcome = "needs_checking";
      }
    }
  }
  if (outcome === "succeeded") {
    try {
      await tellRefundOutcome(privilegedSql(), refundId, outcome, { email: getEmailProvider(), siteUrl: siteUrl() });
    } catch {
      // The refund stands; the screens show it.
    }
  }
  refresh();
  return { ok: outcome === "succeeded" || outcome === "pending", message: `${formatPesos(amount)}: ${REFUND_MESSAGES[outcome]}` };
}

/** A person settles a gateway refund that is still waiting, after checking the gateway's own records. */
export async function resolveRefundAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const refundId = form.id("refund_id");
  const result = form.choice("result", ["succeeded", "failed"] as const, "Choose what happened.");
  const note = form.text("note", { required: "Write what you found.", max: 300 });
  if (note !== "" && note.length < 3) form.errors.note = "Write what you found.";
  if (!form.ok || !result) return form.failed("Nothing was changed.");
  if (!refundId) return { ok: false, message: "That refund could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("resolve_refund", { p_refund_id: refundId, p_succeeded: result === "succeeded", p_note: note });
  if (error) return { ok: false, message: dbMessage(error, "Nothing was changed."), values: form.values };
  refresh();
  return { ok: true, message: result === "succeeded" ? "Marked as refunded. The ledger and the charges were updated." : "Marked as not refunded. The money is back on the payment." };
}
