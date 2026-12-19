"use server";

import { refresh } from "next/cache";
import type { FormState } from "@/lib/auth/form-state";
import { officeStaff, signedIn } from "@/lib/auth/guards";
import { formReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { formatPesos } from "@/lib/money";
import { NOT_TOLD, tell, tellOffice } from "@/lib/notify/tell";
import { isPrivatePath } from "@/lib/storage/private-paths";
import { OFFLINE_METHODS, PROOF_METHODS, formatReceiptNumber } from "./constants";
import { readAmount, tickedCharges } from "./forms";

/**
 * Offline billing (rules 16, 30, 37, 38, 41). Every write goes through a
 * database function that checks who is calling and does the whole rule in
 * one transaction; these actions read the form, call it, and tell the tenant.
 */

const told = (saved: boolean, message: string) => (saved ? message : `${message} ${NOT_TOLD}`);

export async function recordPaymentAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const leaseId = form.id("lease_id");
  const amount = readAmount(form, "amount", "Enter the amount received.");
  const method = form.choice("method", OFFLINE_METHODS, "Choose how it was paid.");
  const paidOn = form.date("paid_on");
  const reference = form.text("reference", { max: 100 });
  const note = form.text("note", { max: 500 });
  const chargeId = form.id("charge_id");
  if (!form.ok || amount === null || !method) return form.failed("Nothing was recorded. Fix the marked fields and try again.");
  if (!leaseId) return { ok: false, message: "That lease could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };

  const ticked = tickedCharges(formData);
  const first = chargeId ? [chargeId] : ticked;
  const { data: paymentId, error } = await who.supabase.rpc("record_payment", {
    p_lease_id: leaseId,
    p_amount_centavos: amount,
    p_method: method,
    p_paid_on: paidOn,
    p_reference: reference,
    p_note: note,
    p_charge_ids: first.length > 0 ? first : null,
  });
  if (error || !paymentId) return { ok: false, message: dbMessage(error ?? {}, "The payment was not recorded. Nothing was changed."), values: form.values };

  const [{ data: receipt }, { data: payment }] = await Promise.all([
    who.supabase.from("receipts").select("id, number").eq("payment_id", paymentId).maybeSingle(),
    who.supabase.from("payments").select("payer_id").eq("id", paymentId).maybeSingle(),
  ]);
  const number = receipt ? formatReceiptNumber(receipt.number) : null;
  const saved = payment?.payer_id
    ? await tell({
        userId: payment.payer_id,
        kind: "payment.confirmed",
        title: "We received your payment",
        body: `We recorded your payment of ${formatPesos(amount)}.${number ? ` Receipt ${number} is in your account.` : ""}`,
        link: "/account/payments",
        dedupeKey: `payment:${paymentId}:confirmed`,
      })
    : false;
  refresh();
  return { ok: true, message: told(saved, `Recorded ${formatPesos(amount)}${number ? `, receipt ${number}` : ""}. It was applied to the oldest charges first.`) };
}

export async function voidChargeAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const chargeId = form.id("charge_id", { required: "Choose the charge to void." });
  const reason = form.text("reason", { required: "Give a reason.", max: 300 });
  if (reason !== "" && reason.length < 3) form.errors.reason = "Give a reason.";
  if (!form.ok || !chargeId) return form.failed("Nothing was changed.");
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("void_charge", { p_charge_id: chargeId, p_reason: reason });
  if (error) return { ok: false, message: dbMessage(error, "The charge was not voided. Nothing was changed."), values: form.values };
  refresh();
  return { ok: true, message: "Charge voided. If it had a payment on it, that money now shows as not yet applied: apply it to another charge or refund it." };
}

export async function applyCreditAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const paymentId = form.id("payment_id");
  const chargeId = form.id("charge_id");
  if (!form.ok) return form.failed("Nothing was changed.");
  if (!paymentId) return { ok: false, message: "That payment could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data: applied, error } = await who.supabase.rpc("apply_payment_credit", { p_payment_id: paymentId, p_charge_id: chargeId });
  if (error) return { ok: false, message: dbMessage(error, "Nothing was applied. Try again."), values: form.values };
  refresh();
  return { ok: true, message: `Applied ${formatPesos(applied ?? 0)}.` };
}

// ---------------------------------------------------------------------------
// Proofs of payment (rules 30, 33)
// ---------------------------------------------------------------------------

/** A tenant sends a proof of a bank transfer or e-wallet payment. Nothing is counted until staff approve it. */
export async function submitProofAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const leaseId = form.id("lease_id");
  const amount = readAmount(form, "amount", "Enter the amount you sent.");
  const method = form.choice("method", PROOF_METHODS, "Choose how you sent it.");
  const paidOn = form.date("paid_on", { required: "Enter the date you sent it." });
  const reference = form.text("reference", { max: 100 });
  const proofPath = form.text("proof_path", { max: 200 });
  if (!form.ok || amount === null || !method || !paidOn) return form.failed("Nothing was sent. Fix the marked fields and send again.");
  if (!leaseId) return { ok: false, message: "That lease could not be found.", values: form.values };
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  if (!isPrivatePath(proofPath, "proofs", who.viewer.id)) {
    return { ok: false, message: "Attach a photo or screenshot of the transfer, then send again.", values: form.values };
  }
  const ticked = tickedCharges(formData);
  const { data: paymentId, error } = await who.supabase.rpc("submit_payment_proof", {
    p_lease_id: leaseId,
    p_amount_centavos: amount,
    p_method: method,
    p_paid_on: paidOn,
    p_reference: reference,
    p_proof_path: proofPath,
    p_charge_ids: ticked.length > 0 ? ticked : null,
  });
  if (error || !paymentId) return { ok: false, message: dbMessage(error ?? {}, "Your proof was not sent. Try again."), values: form.values };
  await tellOffice({
    kind: "payment.proof_submitted",
    title: "A proof of payment is waiting",
    body: `A tenant sent a proof of payment of ${formatPesos(amount)}. Open it to approve or reject.`,
    link: "/admin/finance/proofs",
    dedupeKey: `payment:${paymentId}:proof_submitted`,
  });
  refresh();
  return { ok: true, message: `Your proof of ${formatPesos(amount)} was sent. It is not counted yet: our staff check it first, and you are told the result here.` };
}

export async function approveProofAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const paymentId = form.id("payment_id");
  if (!paymentId) return { ok: false, message: "That payment could not be found." };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("approve_payment_proof", { p_payment_id: paymentId });
  if (error) return { ok: false, message: dbMessage(error, "The proof was not approved. Nothing was changed.") };
  const [{ data: receipt }, { data: payment }] = await Promise.all([
    who.supabase.from("receipts").select("number").eq("payment_id", paymentId).maybeSingle(),
    who.supabase.from("payments").select("payer_id, amount_centavos").eq("id", paymentId).maybeSingle(),
  ]);
  const number = receipt ? formatReceiptNumber(receipt.number) : null;
  const saved = payment?.payer_id
    ? await tell({
        userId: payment.payer_id,
        kind: "payment.confirmed",
        title: "Your payment was confirmed",
        body: `We checked your proof and confirmed your payment of ${formatPesos(payment.amount_centavos)}.${number ? ` Receipt ${number} is in your account.` : ""}`,
        link: "/account/payments",
        dedupeKey: `payment:${paymentId}:confirmed`,
      })
    : false;
  refresh();
  return { ok: true, message: told(saved, `Approved${number ? `, receipt ${number}` : ""}. The payment was applied to the tenant's charges.`) };
}

export async function rejectProofAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const paymentId = form.id("payment_id");
  const reason = form.text("reason", { required: "Give a reason. The tenant is shown it.", max: 1000 });
  if (reason !== "" && reason.length < 3) form.errors.reason = "Give a reason. The tenant is shown it.";
  if (!form.ok) return form.failed("Nothing was changed.");
  if (!paymentId) return { ok: false, message: "That payment could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("reject_payment_proof", { p_payment_id: paymentId, p_reason: reason });
  if (error) return { ok: false, message: dbMessage(error, "The proof was not rejected. Nothing was changed."), values: form.values };
  const { data: payment } = await who.supabase.from("payments").select("payer_id, amount_centavos").eq("id", paymentId).maybeSingle();
  const saved = payment?.payer_id
    ? await tell({
        userId: payment.payer_id,
        kind: "payment.rejected",
        title: "Your proof of payment was not accepted",
        body: `We could not accept your proof of ${formatPesos(payment.amount_centavos)}. Reason: ${reason}. Your charges are unchanged. You can send a new proof.`,
        link: "/account/payments",
        dedupeKey: `payment:${paymentId}:rejected`,
      })
    : false;
  refresh();
  return { ok: true, message: told(saved, "Rejected. The charges are unchanged.") };
}
